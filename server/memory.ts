import { Router } from "express";
import { z } from "zod";
import { access, canEdit, lockEditor, missing } from "./access.js";
import { db, HttpError, origin, transaction } from "./db.js";
import { changed, presence } from "./live.js";
import { memoryInput, memoryPage, memoryQuery } from "./memory-input.js";

export const memory = Router();
const page = z.string().regex(/^\d+$/).transform(Number).pipe(memoryPage).default(0);
const pageSize = 10;
const url = (id: string) => origin + "/a/" + id;
const snapshots = `SELECT m.revision,m.version,m.purpose,m.constraints,m.decisions,m.sources,
    u.name,m.agent,m.created FROM artifact_memory m JOIN users u ON u.id=m.author
    WHERE m.artifact=a.id ORDER BY m.revision DESC`;

// Select the latest revision before matching. Search the values, never JSON keys or escapes.
memory.get("/memory/search", async (req, res) => {
  const query = memoryQuery.parse(req.query.q);
  const offset = page.parse(req.query.page) * pageSize;
  const { rows } = await db.query(
    `SELECT a.id,a.title,a.current_version AS version,m.revision,hit.field,hit.snippet
    FROM artifacts a
    CROSS JOIN LATERAL (
      SELECT revision,purpose,constraints,decisions,sources,created FROM artifact_memory
      WHERE artifact=a.id ORDER BY revision DESC LIMIT 1
    ) m
    CROSS JOIN LATERAL (
      SELECT field,substr(value,greatest(1,strpos(lower(value),lower($2))-80),320) AS snippet
      FROM (
        VALUES ('purpose',m.purpose),('constraints',m.constraints),('sources',m.sources)
        UNION ALL
        SELECT entry.key,entry.value FROM jsonb_array_elements(m.decisions) AS d(pair)
        CROSS JOIN LATERAL jsonb_each_text(d.pair) entry
      ) AS fields(field,value)
      WHERE strpos(lower(value),lower($2))>0 ORDER BY field,value LIMIT 1
    ) hit
    WHERE ${access} ORDER BY m.created DESC,a.id LIMIT $3 OFFSET $4`,
    [res.locals.user.id, query, pageSize + 1, offset],
  );
  res.json({
    items: rows.slice(0, pageSize).map((item) => ({ ...item, url: url(item.id) })),
    more: rows.length > pageSize,
  });
});

memory.get("/:id/context", async (req, res) => {
  const user = res.locals.user;
  const { rows } = await db.query(
    `SELECT a.id,a.title,a.current_version AS version,v.filename,v.note,${canEdit} AS can_edit,
      (SELECT row_to_json(s) FROM (${snapshots} LIMIT 1) s) AS memory,
      (SELECT count(*)::int FROM threads WHERE artifact=a.id AND NOT resolved) AS open,
      (SELECT coalesce(json_agg(f),'[]') FROM (
        SELECT t.id,t.version,t.review_id IS NOT NULL AS guest_thread,t.priority,
          (SELECT left(body,500) FROM messages WHERE thread=t.id ORDER BY created,id LIMIT 1) AS text
        FROM threads t WHERE t.artifact=a.id AND NOT t.resolved
        ORDER BY t.created DESC,t.id LIMIT 5
      ) f) AS feedback
    FROM artifacts a JOIN versions v ON v.artifact=a.id AND v.version=a.current_version
    WHERE ${access} AND a.id=$2`,
    [user.id, z.uuid().parse(req.params.id)],
  );
  const item = rows[0];
  if (!item) throw missing();
  item.memory ??= {
    revision: 0,
    version: item.version,
    purpose: "",
    constraints: "",
    decisions: [],
    sources: "",
    name: null,
    agent: null,
    created: null,
  };
  if (user.agent) presence(item.id, user, item.version, "Read context");
  res.json({ ...item, url: url(item.id) });
});

memory.get("/:id/memory", async (req, res) => {
  const offset = page.parse(req.query.page) * pageSize;
  const { rows } = await db.query(
    `SELECT (SELECT coalesce(json_agg(s),'[]') FROM (${snapshots} LIMIT $3 OFFSET $4) s) AS items
    FROM artifacts a WHERE ${access} AND a.id=$2`,
    [res.locals.user.id, z.uuid().parse(req.params.id), pageSize + 1, offset],
  );
  if (!rows[0]) throw missing();
  const { items } = rows[0];
  res.json({ items: items.slice(0, pageSize), more: items.length > pageSize });
});

memory.put("/:id/memory", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const user = res.locals.user;
  const input = memoryInput.parse(req.body);
  const { item, snapshot } = await transaction(async (client) => {
    const item = await lockEditor(client, id, user.id);
    if (item.current_version !== input.base_version)
      throw new HttpError(409, "The file changed. Read the latest context and reconcile your draft.");

    // A new statement after the lock sees any memory committed by the previous writer.
    const { rows } = await client.query(
      `INSERT INTO artifact_memory(artifact,revision,version,purpose,constraints,decisions,sources,author,agent)
      SELECT $1,latest+1,$3,$4,$5,$6,$7,$8,$9
      FROM (SELECT coalesce(max(revision),0) AS latest FROM artifact_memory WHERE artifact=$1) m
      WHERE latest=$2
      RETURNING revision,version,purpose,constraints,decisions,sources,agent,to_json(created) AS created`,
      [
        item.id,
        input.base_revision,
        item.current_version,
        input.purpose,
        input.constraints,
        JSON.stringify(input.decisions),
        input.sources,
        user.id,
        user.agent,
      ],
    );
    if (!rows[0])
      throw new HttpError(409, "Memory changed. Read the latest context and reconcile your draft.");
    return { item, snapshot: { ...rows[0], name: user.name } };
  });
  await changed(item);
  if (user.agent) presence(item.id, user, item.current_version, "Updated memory");
  res.json(snapshot);
});
