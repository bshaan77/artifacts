import type pg from "pg";
import { z } from "zod";
import { anchor, intent, priority } from "./annotations.js";
import { HttpError } from "./db.js";
import type { User } from "./auth.js";

export const version = z.coerce.number().int().positive().max(2147483647);
const body = z.string().trim().min(1).max(10000);
export const comment = z.object({
  body,
  anchor: anchor.nullish(),
  intent: intent.default("comment"),
  priority: priority.default("normal"),
});
export const reply = z
  .object({ body: body.optional(), resolved: z.boolean().optional() })
  .refine((input) => !!input.body || input.resolved !== undefined, "Write a reply or set a resolution.");
export const guestName = z.string().trim().min(1).max(60);

export async function listThreads(client: pg.PoolClient, id: string, openOnly: boolean, reviewId?: string) {
  const result = await client.query(
    `SELECT t.id, t.version, t.anchor, t.resolved, t.created, t.intent, t.priority,
      t.review_id IS NOT NULL AS guest_thread,
      CASE WHEN $3::uuid IS NULL THEN t.resolved_version END AS resolved_version,
      json_agg(jsonb_build_object('id',m.id,'name',coalesce(m.guest_name,u.name),
        'guest',m.guest_name IS NOT NULL,'agent',m.agent,'body',m.body,'created',m.created)
        || CASE WHEN $3::uuid IS NULL THEN jsonb_build_object('author',m.author) ELSE '{}'::jsonb END
        ORDER BY m.created,m.id) AS messages
      FROM threads t JOIN messages m ON t.id=m.thread LEFT JOIN users u ON u.id=m.author
      WHERE t.artifact=$1 AND ($2=false OR NOT t.resolved)
      AND ($3::uuid IS NULL OR t.review_id=$3)
      GROUP BY t.id ORDER BY t.created,t.id`,
    [id, openOnly, reviewId],
  );
  return result.rows;
}

type Author = { user: User; guest?: never } | { user?: never; guest: string };
async function message(client: pg.PoolClient, thread: string, author: Author, text: string) {
  await client.query("INSERT INTO messages(thread,author,agent,guest_name,body) VALUES ($1,$2,$3,$4,$5)", [
    thread,
    author.user?.id,
    author.user?.agent,
    author.guest,
    text,
  ]);
}

export async function startThread(
  client: pg.PoolClient,
  id: string,
  revision: number,
  author: Author,
  input: z.infer<typeof comment>,
  reviewId?: string,
) {
  const result = await client.query(
    `INSERT INTO threads(artifact,version,anchor,intent,priority,review_id)
      SELECT artifact,version,$3,$4,$5,$6 FROM versions WHERE artifact=$1 AND version=$2 RETURNING id`,
    [id, revision, input.anchor, input.intent, input.priority, reviewId],
  );
  if (!result.rowCount) throw new HttpError(404, "Revision unavailable.");
  const thread = result.rows[0].id;
  await message(client, thread, author, input.body);
  return thread;
}

export async function respond(
  client: pg.PoolClient,
  id: string,
  thread: string,
  author: Author,
  input: z.infer<typeof reply>,
  reviewId?: string,
): Promise<string | null> {
  const result = await client.query(
    `UPDATE threads t SET resolved=coalesce($3,t.resolved),
      resolved_version=CASE
        WHEN $3=false THEN NULL
        WHEN $3=true AND NOT t.resolved THEN a.current_version
        ELSE t.resolved_version END
      FROM artifacts a WHERE t.id=$1 AND t.artifact=$2 AND a.id=t.artifact
        AND ($4::uuid IS NULL OR t.review_id=$4) RETURNING t.review_id`,
    [thread, id, input.resolved, reviewId],
  );
  if (!result.rowCount) throw new HttpError(404, "Thread unavailable.");
  if (input.body) await message(client, thread, author, input.body);
  return result.rows[0].review_id;
}
