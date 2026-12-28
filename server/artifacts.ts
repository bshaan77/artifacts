import { Router, type Response } from "express";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import multer from "multer";
import { z } from "zod";
import { db, hash, secret, HttpError, transaction, origin, maxBytes } from "./db.js";
import { read, store, remove } from "./storage.js";
import { authenticate } from "./auth.js";

const visibility = z.enum(["workspace", "private"]);
const title = z.string().trim().min(1).max(160);
const note = z.string().trim().max(500).default("");
const version = z.coerce.number().int().positive().max(2147483647);
const body = z.string().trim().min(1).max(10000);
const coordinate = z.number().min(0).max(1);
const anchor = z.union([
  z.object({
    x: coordinate,
    y: coordinate,
    path: z.array(z.number().int().nonnegative()).max(32).optional(),
    tag: z.string().max(64).optional(),
    dx: coordinate.optional(),
    dy: coordinate.optional(),
  }),
  z.object({ seconds: z.number().nonnegative() }),
  z.object({ line: z.number().int().positive() }),
  z.object({ page: z.number().int().positive() }),
]);
const upload = multer({
  dest: tmpdir(),
  limits: { fileSize: maxBytes, files: 1, fields: 6, fieldSize: 2048 },
});
const missing = () => new HttpError(404, "Artifact or revision unavailable.");
const header = `SELECT a.id, a.title, a.author, u.name, a.visibility,
  a.current_version AS version, a.updated, v.filename, v.size::float8 AS size,
  (SELECT count(*)::int FROM threads WHERE artifact=a.id AND NOT resolved) AS open
  FROM artifacts a JOIN users u ON u.id=a.author
  JOIN versions v ON v.artifact=a.id AND v.version=a.current_version`;
const access = "(a.author=$1 OR a.visibility='workspace')";
const url = (id: string) => origin + "/a/" + id;

async function getArtifact(res: Response, id: string, owner = false) {
  const item = (
    await db.query(`${header} WHERE ${access} AND a.id=$2`, [res.locals.user.id, z.uuid().parse(id)])
  ).rows[0];
  if (!item) throw missing();
  if (owner && item.author !== res.locals.user.id)
    throw new HttpError(403, "Only the owner can make this change.");
  return { ...item, url: url(id) };
}

async function download(res: Response, row: { storage_key: string; filename: string; size: number }) {
  if (!row) throw missing();
  res.attachment(row.filename);
  res.set("Content-Security-Policy", "default-src 'none'; sandbox");
  res.set("Content-Length", String(row.size));
  res.type("application/octet-stream");
  await pipeline(await read(row.storage_key), res);
}

// Public links expose one immutable file, without membership or discussion data.
export const shared = Router();
shared.get("/:id/:version{/:action}", async (req, res) => {
  const { id, version: revision, action } = req.params;
  const { rows } = await db.query(
    `SELECT v.storage_key, a.title, v.filename,
    v.size::float8 AS size, v.version FROM shares s JOIN versions v USING(artifact,version)
    JOIN artifacts a ON a.id=s.artifact WHERE s.artifact=$1 AND s.version=$2
    AND s.digest=$3 AND s.expires>now()`,
    [z.uuid().parse(id), version.parse(revision), hash(req.get("X-Artifact-Link") || "")],
  );
  if (!rows.length) throw missing();
  if (action === "file") return download(res, rows[0]);
  const { storage_key, ...snapshot } = rows[0];
  res.json(snapshot);
});

export const artifacts = Router();
artifacts.use(authenticate);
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

artifacts.get("/:id", async (req, res) => {
  const item = await getArtifact(res, req.params.id);
  const revisions = await db.query(
    `SELECT v.version,v.filename,v.size::float8 AS size,v.note,v.created,
    s.expires AS shared_until FROM versions v LEFT JOIN shares s USING(artifact,version)
    WHERE v.artifact=$1 ORDER BY v.version DESC`,
    [item.id],
  );
  res.json({ ...item, versions: revisions.rows });
});

artifacts.get("/:id/versions/:version/file", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id);
  const file = await db.query("SELECT * FROM versions WHERE artifact=$1 AND version=$2", [
    id,
    version.parse(req.params.version),
  ]);
  await download(res, file.rows[0]);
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
    if (id) await getArtifact(res, id, true);
    await store(key, file);
    const saved = await transaction(async (client) => {
      let item;
      if (id) {
        const updated = await client.query(
          `UPDATE artifacts SET current_version=current_version+1, updated=now()
          WHERE id=$1 AND author=$2 AND current_version=$3
          RETURNING id, current_version AS version`,
          [id, user.id, input.baseVersion],
        );
        if (!updated.rowCount)
          throw new HttpError(409, "Another version was published. Refresh before updating.");
        item = updated.rows[0];
      } else {
        item = (
          await client.query(
            `INSERT INTO artifacts(author,title,visibility) VALUES ($1,$2,$3)
          RETURNING id, current_version AS version`,
            [user.id, input.title || filename, input.visibility],
          )
        ).rows[0];
      }
      await client.query(
        `INSERT INTO versions(artifact,version,filename,size,storage_key,note)
        VALUES ($1,$2,$3,$4,$5,$6)`,
        [item.id, item.version, filename, file.size, key, input.note],
      );
      return { ...item, url: url(item.id) };
    }).catch(async (error) => {
      // A failed commit can have an ambiguous result. Check before removing the file.
      const existing = await db.query("SELECT 1 FROM versions WHERE storage_key=$1", [key]);
      if (!existing.rowCount) await remove(key);
      throw error;
    });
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
  const item = await getArtifact(res, req.params.id, true);
  const source = version.parse(req.params.version);
  const result = await transaction(async (client) => {
    const updated = await client.query(
      `UPDATE artifacts SET current_version=current_version+1, updated=now()
      WHERE id=$1 AND current_version=$2 RETURNING current_version`,
      [item.id, version.parse(req.body.baseVersion)],
    );
    if (!updated.rowCount) throw new HttpError(409, "Refresh to see the latest version.");
    const revision = updated.rows[0].current_version;
    const inserted = await client.query(
      `INSERT INTO versions(artifact,version,filename,size,storage_key,note)
      SELECT artifact,$3,filename,size,storage_key,$4 FROM versions WHERE artifact=$1 AND version=$2`,
      [item.id, source, revision, "Restored from v" + source],
    );
    if (!inserted.rowCount) throw missing();
    return revision;
  });
  res.json({ version: result });
});

artifacts.patch("/:id", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  const changes = z.object({ title: title.optional(), visibility: visibility.optional() }).parse(req.body);
  await db.query(
    `UPDATE artifacts SET title=coalesce($2,title), visibility=coalesce($3,visibility)
    WHERE id=$1`,
    [id, changes.title, changes.visibility],
  );
  res.json({ ok: true });
});

artifacts.post("/:id/versions/:version/share", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  if (res.locals.user.agent) throw new HttpError(403, "Manage external links in the browser.");
  const n = version.parse(req.params.version);
  const code = secret();
  const result = await db.query(
    `INSERT INTO shares(artifact,version,digest,expires)
    SELECT artifact,version,$3,now()+interval '7 days' FROM versions WHERE artifact=$1 AND version=$2
    ON CONFLICT(artifact,version) DO UPDATE SET digest=excluded.digest, expires=excluded.expires`,
    [id, n, hash(code)],
  );
  if (!result.rowCount) throw missing();
  res.json({ url: `${origin}/s/${id}/${n}#key=${code}` });
});
artifacts.delete("/:id/versions/:version/share", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id, true);
  if (res.locals.user.agent) throw new HttpError(403, "Manage external links in the browser.");
  await db.query("DELETE FROM shares WHERE artifact=$1 AND version=$2", [
    id,
    version.parse(req.params.version),
  ]);
  res.json({ ok: true });
});

artifacts.get("/:id/threads", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id);
  const result = await db.query(
    `SELECT t.id, t.version, t.anchor, t.resolved, t.created,
    json_agg(json_build_object('id',m.id,'name',u.name,'author',m.author,'agent',m.agent,
      'body',m.body,'created',m.created) ORDER BY m.created,m.id) AS messages
    FROM threads t JOIN messages m ON t.id=m.thread JOIN users u ON u.id=m.author
    WHERE t.artifact=$1 AND ($2=false OR NOT t.resolved) GROUP BY t.id ORDER BY t.created`,
    [id, req.query.open === "true"],
  );
  res.json(result.rows);
});

artifacts.post("/:id/threads", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id);
  const input = z.object({ version, body, anchor: anchor.nullish() }).parse(req.body);
  const user = res.locals.user;
  const thread = await transaction(async (client) => {
    const row = await client.query(
      `INSERT INTO threads(artifact,version,anchor)
      SELECT artifact,version,$3 FROM versions WHERE artifact=$1 AND version=$2 RETURNING id`,
      [id, input.version, input.anchor],
    );
    if (!row.rowCount) throw missing();
    const threadId = row.rows[0].id;
    await client.query("INSERT INTO messages(thread,author,agent,body) VALUES ($1,$2,$3,$4)", [
      threadId,
      user.id,
      user.agent,
      input.body,
    ]);
    return threadId;
  });
  res.status(201).json({ id: thread });
});

artifacts.post("/:id/threads/:thread", async (req, res) => {
  const { id } = await getArtifact(res, req.params.id);
  const input = z.object({ body: body.optional(), resolved: z.boolean().optional() }).parse(req.body);
  const user = res.locals.user;
  const thread = z.uuid().parse(req.params.thread);
  await transaction(async (client) => {
    const row = await client.query(
      `UPDATE threads SET resolved=coalesce($3,resolved)
      WHERE id=$1 AND artifact=$2`,
      [thread, id, input.resolved],
    );
    if (!row.rowCount) throw missing();
    if (input.body)
      await client.query("INSERT INTO messages(thread,author,agent,body) VALUES ($1,$2,$3,$4)", [
        thread,
        user.id,
        user.agent,
        input.body,
      ]);
  });
  res.json({ ok: true });
});
