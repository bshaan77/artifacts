import type pg from "pg";
import { z } from "zod";
import { HttpError } from "./db.js";

// Member queries use a for the artifact and $1 for the authenticated user.
export const canEdit = `(a.author=$1 OR EXISTS (
  SELECT 1 FROM artifact_editors e WHERE e.artifact=a.id AND e.user_id=$1))`;
export const access = `(a.visibility='workspace' OR ${canEdit})`;
export const missing = () => new HttpError(404, "Artifact or revision unavailable.");

interface LockedArtifact {
  id: string;
  author: string;
  visibility: string;
  current_version: number;
}

async function lockArtifact(client: pg.PoolClient, id: string, userId: string, edit: boolean) {
  // A grant can change while the row lock waits. Use a fresh statement snapshot
  // after acquiring it, and hold membership stable until this transaction ends.
  const locked = await client.query(
    `SELECT 1 FROM artifacts a WHERE ${access} AND a.id=$2 FOR ${edit ? "UPDATE" : "SHARE"} OF a`,
    [userId, z.uuid().parse(id)],
  );
  if (!locked.rowCount) throw missing();
  const { rows } = await client.query<LockedArtifact & { can_edit: boolean }>(
    `SELECT a.id,a.author,a.visibility,a.current_version,${canEdit} AS can_edit
     FROM artifacts a JOIN users u ON u.id=$1 AND u.active
     WHERE a.id=$2 AND ${access} FOR SHARE OF u`,
    [userId, id],
  );
  if (!rows.length) throw missing();
  const { can_edit, ...item } = rows[0];
  if (edit && !can_edit) throw new HttpError(403, "Only the owner or an editor can make this change.");
  return item;
}

export function lockEditor(client: pg.PoolClient, id: string, userId: string) {
  return lockArtifact(client, id, userId, true);
}

export function lockReader(client: pg.PoolClient, id: string, userId: string) {
  return lockArtifact(client, id, userId, false);
}
