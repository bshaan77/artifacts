import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import multer from "multer";
import { z } from "zod";
import { db, hash, secret, HttpError, transaction, origin, maxBytes } from "./db.js";
import { read, store, remove } from "./storage.js";
import { rateLimit } from "express-rate-limit";
import { cursor } from "./annotations.js";
import { changed, notify, stream, presence, disconnect } from "./live.js";
import { comment, guestName, listThreads, reply, respond, startThread, version } from "./discussion.js";
import { authenticate } from "./auth.js";
import { access, canEdit, lockEditor, lockReader, missing } from "./access.js";
import { memory } from "./memory.js";

const visibility = z.enum(["workspace", "private"]);
const title = z.string().trim().min(1).max(160);
const note = z.string().trim().max(500).default("");
const upload = multer({
  dest: tmpdir(),
  limits: { fileSize: maxBytes, files: 1, fields: 6, fieldSize: 2048 },
});
const header = `SELECT a.id, a.title, a.author, u.name, a.visibility, ${canEdit} AS can_edit,
  a.current_version AS version, a.updated, v.filename, v.size::float8 AS size,
  (SELECT count(*)::int FROM threads WHERE artifact=a.id AND NOT resolved) AS open
  FROM artifacts a JOIN users u ON u.id=a.author
  JOIN versions v ON v.artifact=a.id AND v.version=a.current_version`;
const url = (id: string) => origin + "/a/" + id;

function requireOwner(item: { author: string }, userId: string) {
  if (item.author !== userId) throw new HttpError(403, "Only the owner can make this change.");
}

async function getArtifact(res: Response, id: string, owner = false) {
  const item = (
    await db.query(`${header} WHERE ${access} AND a.id=$2`, [res.locals.user.id, z.uuid().parse(id)])
  ).rows[0];
  if (!item) throw missing();
  if (owner) requireOwner(item, res.locals.user.id);
  return { ...item, url: url(item.id) };
}

async function download(res: Response, row: { storage_key: string; filename: string; size: number }) {
  if (!row) throw missing();
  res.attachment(row.filename);
  res.set("Content-Security-Policy", "default-src 'none'; sandbox");
  res.set("Content-Length", String(row.size));
  res.type("application/octet-stream");
  await pipeline(await read(row.storage_key), res);
}

// A fresh review ID isolates each link, including replacements for the same revision.
export const shared = Router();
const guestLimit = rateLimit({
  windowMs: 60000,
  limit: 40,
  handler: (_req, res) => res.status(429).json({ error: "Please retry in one minute." }),
});
const shareTopic = (id: string, n: number) => `share/${id}/${n}`;
function linkParams(req: Request) {
  return [
    z.uuid().parse(req.params.id).toLowerCase(),
    version.parse(req.params.version),
    hash(req.get("X-Artifact-Link") || ""),
  ] as const;
}
shared.get("/:id/:version{/:action}", async (req, res) => {
  const [id, n, digest] = linkParams(req);
  const { action } = req.params;
  const row = await transaction(async (client) => {
    // Hold the link through subscription or thread retrieval so rotation cannot slip between checks.
    const { rows } = await client.query(
      `SELECT v.storage_key, a.title, v.filename, v.size::float8 AS size, v.version,
      s.allow_comments,s.review_id,s.expires FROM shares s JOIN versions v USING(artifact,version)
      JOIN artifacts a ON a.id=s.artifact WHERE s.artifact=$1 AND s.version=$2
      AND s.digest=$3 AND s.expires>now() FOR SHARE OF s`,
      [id, n, digest],
    );
    const link = rows[0];
    if (!link) throw missing();
    if (action === "events") {
      const topics = [shareTopic(id, n)];
      if (link.allow_comments) topics.push("review/" + link.review_id);
      return stream(res, topics, link.expires);
    }
    if (action === "threads" && link.allow_comments) return listThreads(client, id, false, link.review_id);
    if (action && action !== "file") throw missing();
    return link;
  });
  if (action === "events") return;
  if (action === "threads") return res.json(row);
  if (action === "file") return download(res, row);
  const { storage_key, review_id, ...snapshot } = row;
  res.json(snapshot);
});

shared.post("/:id/:version/threads{/:thread}", guestLimit, async (req, res) => {
  const [id, n, digest] = linkParams(req);
  const result = await transaction(async (client) => {
    // Serialise writes against revocation or rotation. Guests can reply only inside this link.
    const { rows } = await client.query(
      `SELECT review_id,author,visibility FROM shares s JOIN artifacts a ON a.id=s.artifact
       WHERE s.artifact=$1 AND s.version=$2 AND s.digest=$3 AND s.allow_comments
       AND s.expires>now() FOR SHARE OF s`,
      [id, n, digest],
    );
    const share = rows[0];
    if (!share) throw missing();
    const author = { guest: guestName.parse(req.body?.name) };
    const input = comment.parse(req.body);
    if (req.body.version !== undefined && version.parse(req.body.version) !== n) throw missing();
    if (req.body.resolved !== undefined)
      throw new HttpError(403, "Only workspace members can resolve feedback.");
    let thread;
    if (req.params.thread) {
      thread = z.uuid().parse(req.params.thread);
      await respond(client, id, thread, author, { body: input.body }, share.review_id);
    } else {
      thread = await startThread(client, id, n, author, input, share.review_id);
    }
    return { ...share, thread };
  });
  await changed({ id, ...result });
  notify("review/" + result.review_id);
  res.status(req.params.thread ? 200 : 201).json({ id: result.thread });
});

export const artifacts = Router();
artifacts.use(authenticate);
artifacts.use(memory);
artifacts.get("/", async (req, res) => {
  const query = z.string().max(160).default("").parse(req.query.q);
  const page = z.coerce.number().int().min(0).default(0).parse(req.query.page);
  const result = await db.query(
    `${header} WHERE ${access}
    AND ($3=false OR a.author=$1)
    AND strpos(lower(concat_ws(' ',a.title,u.name,v.filename)),lower($2))>0
    ORDER BY a.updated DESC, a.id LIMIT 61 OFFSET $4`,
    [res.locals.user.id, query, req.query.mine === "true", page * 60],
  );
  res.json({
    items: result.rows.slice(0, 60).map((item) => ({ ...item, url: url(item.id) })),
    more: result.rows.length > 60,
  });
});

artifacts.get("/events", (_req, res) => {
  const { user, sessionExpiry } = res.locals;
  stream(res, ["workspace", "library/" + user.id, "sessions/" + user.id], sessionExpiry);
});
artifacts.get("/:id/events", async (req, res) => {
  const { user, sessionExpiry } = res.locals;
  if (user.agent) throw new HttpError(403, "A browser session is required.");
  // Subscribe before releasing the lock so revocation cannot miss this stream.
  await transaction(async (client) => {
    const { id } = await lockReader(client, req.params.id, user.id);
    stream(res, [id, "sessions/" + user.id], sessionExpiry);
  });
});

const pointerLimit = rateLimit({
  windowMs: 1000,
  limit: 20,
  keyGenerator: (_req, res) => res.locals.user.id,
  handler: (_req, res) => res.status(429).json({ error: "Too many pointer updates." }),
});
artifacts.post("/:id/presence", pointerLimit, async (req, res) => {
  const user = res.locals.user;
  const id = z.uuid().parse(req.params.id).toLowerCase();
  const input = z
    .object({ version, point: cursor.optional(), activity: z.string().trim().min(1).max(64).optional() })
    .parse(req.body);
  const { rowCount } = await db.query(
    `SELECT 1 FROM artifacts a WHERE ${access} AND a.id=$2 AND a.current_version>=$3`,
    [user.id, id, input.version],
  );
  if (!rowCount) throw missing();
  presence(id, user, input.version, user.agent ? input.activity || "Reviewing" : "Viewing", input.point);
  res.json({ ok: true });
});

artifacts.use("/:id/editors", (_req, res, next) => {
  if (res.locals.user.agent) throw new HttpError(403, "Manage editors in the browser.");
  next();
});
artifacts.get("/:id/editors", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  const { rows } = await db.query(
    `SELECT u.id,u.name,u.email,u.active FROM artifact_editors e JOIN users u ON u.id=e.user_id
     WHERE e.artifact=$1 ORDER BY u.name,u.email`,
    [id],
  );
  res.json(rows);
});

artifacts.post("/:id/editors", async (req, res) => {
  const owner = res.locals.user.id;
  const { id, member } = await transaction(async (client) => {
    const item = await lockEditor(client, req.params.id, owner);
    requireOwner(item, owner);
    const email = z.string().trim().pipe(z.email().max(254).toLowerCase()).parse(req.body.email);
    const { rows } = await client.query(
      "SELECT id,name,email,active FROM users WHERE email=$1 AND active FOR SHARE",
      [email],
    );
    const member = rows[0];
    if (!member) throw new HttpError(404, "No active member has this email.");
    if (member.id === owner) throw new HttpError(400, "The owner already has edit access.");
    const inserted = await client.query(
      "INSERT INTO artifact_editors(artifact,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [item.id, member.id],
    );
    if (!inserted.rowCount) throw new HttpError(409, "This member is already an editor.");
    return { id: item.id, member };
  });
  notify("library/" + member.id);
  notify(id);
  res.status(201).json(member);
});

artifacts.delete("/:id/editors/:userId", async (req, res) => {
  const owner = res.locals.user.id;
  const { id, userId } = await transaction(async (client) => {
    const item = await lockEditor(client, req.params.id, owner);
    requireOwner(item, owner);
    const removed = await client.query(
      "DELETE FROM artifact_editors WHERE artifact=$1 AND user_id=$2 RETURNING user_id",
      [item.id, z.uuid().parse(req.params.userId)],
    );
    if (!removed.rowCount) throw new HttpError(404, "Editor unavailable.");
    return { id: item.id, userId: removed.rows[0].user_id };
  });
  disconnect(id, userId);
  notify("library/" + userId);
  notify(id);
  res.json({ ok: true });
});

artifacts.get("/:id", async (req, res) => {
  const item = await getArtifact(res, req.params.id);
  const revisions = await db.query(
    `SELECT v.version,v.filename,v.size::float8 AS size,v.note,v.created,
    v.published_by,p.name AS publisher,v.agent,s.expires AS shared_until,s.allow_comments
    FROM versions v JOIN users p ON p.id=v.published_by LEFT JOIN shares s USING(artifact,version)
    JOIN artifacts a ON a.id=v.artifact WHERE ${access} AND a.id=$2 AND v.version<=$3
    ORDER BY v.version DESC`,
    [res.locals.user.id, item.id, item.version],
  );
  if (!revisions.rowCount) throw missing();
  res.json({ ...item, versions: revisions.rows });
});

artifacts.get("/:id/versions/:version/file", async (req, res) => {
  const user = res.locals.user;
  const { rows } = await db.query(
    `SELECT v.* FROM versions v JOIN artifacts a ON a.id=v.artifact
     WHERE ${access} AND a.id=$2 AND v.version=$3`,
    [user.id, z.uuid().parse(req.params.id), version.parse(req.params.version)],
  );
  if (rows[0] && user.agent) presence(rows[0].artifact, user, rows[0].version, "Read file");
  await download(res, rows[0]);
});

async function publish(res: Response, file: Express.Multer.File | undefined, fields: unknown, id?: string) {
  if (!file) throw new HttpError(400, "Choose a file.");
  const key = randomUUID();
  try {
    const filename = Buffer.from(file.originalname, "latin1")
      .toString("utf8")
      .replace(/[\x00-\x1f/\\]/g, "_");
    z.string().min(1).max(255).parse(filename);
    const input = z
      .object({
        title: title.optional(),
        visibility: visibility.default("private"),
        note,
        baseVersion: id ? version : version.optional(),
      })
      .parse(fields);
    const user = res.locals.user;
    if (id && !(await getArtifact(res, id)).can_edit)
      throw new HttpError(403, "Only the owner or an editor can make this change.");
    await store(key, file);
    const saved = await transaction(async (client) => {
      let item;
      if (id) {
        // Uploading to storage can take time. Check the grant again under the row lock.
        await lockEditor(client, id, user.id);
        const updated = await client.query(
          `UPDATE artifacts SET current_version=current_version+1, updated=now()
          WHERE id=$1 AND current_version=$2
          RETURNING id, author, visibility, current_version AS version`,
          [id, input.baseVersion],
        );
        if (!updated.rowCount)
          throw new HttpError(409, "Another version was published. Refresh before updating.");
        item = updated.rows[0];
      } else {
        item = (
          await client.query(
            `INSERT INTO artifacts(author,title,visibility) VALUES ($1,$2,$3)
          RETURNING id, author, visibility, current_version AS version`,
            [user.id, input.title || filename, input.visibility],
          )
        ).rows[0];
      }
      await client.query(
        `INSERT INTO versions(artifact,version,filename,size,storage_key,note,published_by,agent)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [item.id, item.version, filename, file.size, key, input.note, user.id, user.agent],
      );
      return {
        ...item,
        url: url(item.id),
        can_edit: true,
        published_by: user.id,
        publisher: user.name,
        agent: user.agent,
      };
    }).catch(async (error) => {
      // A failed commit can have an ambiguous result. Check before removing the file.
      const existing = await db.query("SELECT 1 FROM versions WHERE storage_key=$1", [key]);
      if (!existing.rowCount) await remove(key);
      throw error;
    });
    await changed(saved);
    if (user.agent) presence(saved.id, user, saved.version, "Published");
    res.status(201).json(saved);
  } finally {
    await unlink(file.path).catch(() => console.warn("Temporary upload cleanup failed"));
  }
}

artifacts.post("/", upload.single("file"), (req, res) => publish(res, req.file, req.body));
artifacts.post("/:id/versions", upload.single("file"), (req, res) =>
  publish(res, req.file, req.body, String(req.params.id)),
);
artifacts.post("/:id/versions/:version/restore", async (req, res) => {
  const user = res.locals.user;
  const source = version.parse(req.params.version);
  const { item, revision } = await transaction(async (client) => {
    const item = await lockEditor(client, req.params.id, user.id);
    requireOwner(item, user.id);
    const updated = await client.query(
      `UPDATE artifacts SET current_version=current_version+1, updated=now()
      WHERE id=$1 AND current_version=$2 RETURNING current_version`,
      [item.id, version.parse(req.body.baseVersion)],
    );
    if (!updated.rowCount) throw new HttpError(409, "Refresh to see the latest version.");
    const revision = updated.rows[0].current_version;
    const inserted = await client.query(
      `INSERT INTO versions(artifact,version,filename,size,storage_key,note,published_by,agent)
      SELECT artifact,$3,filename,size,storage_key,$4,$5,$6 FROM versions WHERE artifact=$1 AND version=$2`,
      [item.id, source, revision, "Restored from v" + source, user.id, user.agent],
    );
    if (!inserted.rowCount) throw missing();
    return { item, revision };
  });
  await changed(item);
  res.json({ version: revision });
});

artifacts.patch("/:id", async (req, res) => {
  const owner = res.locals.user.id;
  const changes = z.object({ title: title.optional(), visibility: visibility.optional() }).parse(req.body);
  const item = await transaction(async (client) => {
    const item = await lockEditor(client, req.params.id, owner);
    requireOwner(item, owner);
    await client.query(
      `UPDATE artifacts SET title=coalesce($2,title), visibility=coalesce($3,visibility)
      WHERE id=$1`,
      [item.id, changes.title, changes.visibility],
    );
    return item;
  });
  if (changes.visibility === "private" && item.visibility === "workspace") disconnect(item.id);
  if (changes.visibility === "workspace") item.visibility = "workspace";
  await changed(item);
  res.json({ ok: true });
});

artifacts.post("/:id/versions/:version/share", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  if (res.locals.user.agent) throw new HttpError(403, "Manage external links in the browser.");
  const n = version.parse(req.params.version);
  const code = secret();
  const allowComments = z.boolean().default(false).parse(req.body?.allow_comments);
  const result = await db.query(
    `INSERT INTO shares(artifact,version,digest,expires,allow_comments)
    SELECT artifact,version,$3,now()+interval '7 days',$4 FROM versions WHERE artifact=$1 AND version=$2
    ON CONFLICT(artifact,version) DO UPDATE SET digest=excluded.digest, expires=excluded.expires,
    review_id=excluded.review_id, allow_comments=excluded.allow_comments`,
    [id, n, hash(code), allowComments],
  );
  if (!result.rowCount) throw missing();
  notify(id);
  disconnect(shareTopic(id, n));
  res.json({ url: `${origin}/s/${id}/${n}#key=${code}` });
});
artifacts.delete("/:id/versions/:version/share", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  if (res.locals.user.agent) throw new HttpError(403, "Manage external links in the browser.");
  const n = version.parse(req.params.version);
  await db.query("DELETE FROM shares WHERE artifact=$1 AND version=$2", [id, n]);
  notify(id);
  disconnect(shareTopic(id, n));
  res.json({ ok: true });
});

artifacts.get("/:id/threads", async (req, res) => {
  const user = res.locals.user;
  const { item, threads } = await transaction(async (client) => {
    const item = await lockReader(client, req.params.id, user.id);
    const threads = await listThreads(client, item.id, req.query.open === "true");
    return { item, threads };
  });
  if (user.agent) presence(item.id, user, item.current_version, "Read comments");
  res.json(threads);
});

artifacts.post("/:id/threads", async (req, res) => {
  const user = res.locals.user;
  const input = comment.extend({ version }).parse(req.body);
  const { item, thread } = await transaction(async (client) => {
    const item = await lockReader(client, req.params.id, user.id);
    const thread = await startThread(client, item.id, input.version, { user }, input);
    return { item, thread };
  });
  await changed(item);
  res.status(201).json({ id: thread });
});

artifacts.post("/:id/threads/:thread", async (req, res) => {
  const user = res.locals.user;
  const input = reply.parse(req.body);
  const thread = z.uuid().parse(req.params.thread);
  const { item, reviewId } = await transaction(async (client) => {
    const item = await lockReader(client, req.params.id, user.id);
    const reviewId = await respond(client, item.id, thread, { user }, input);
    return { item, reviewId };
  });
  await changed(item);
  if (user.agent) presence(item.id, user, item.current_version, input.body ? "Replied" : "Updated feedback");
  if (reviewId) notify("review/" + reviewId);
  res.json({ ok: true });
});
