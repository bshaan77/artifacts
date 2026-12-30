import pg from "pg";
import { createHash, randomBytes } from "node:crypto";

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const port = Number(process.env.PORT || 3840);
export const origin = new URL(process.env.PUBLIC_URL || `http://localhost:${port}`).origin;
export const maxBytes = Number(process.env.MAX_UPLOAD_MB || 100) * 1024 ** 2;
if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error("Invalid MAX_UPLOAD_MB");

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const secret = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function initialize() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL, email text UNIQUE NOT NULL, password text NOT NULL,
      admin boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS credentials (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users, digest text UNIQUE NOT NULL,
      label text, created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      digest text UNIQUE NOT NULL, expires timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS artifacts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      author uuid NOT NULL REFERENCES users, title text NOT NULL,
      visibility text NOT NULL CHECK (visibility IN ('private','workspace')),
      current_version integer NOT NULL DEFAULT 1,
      updated timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS versions (
      artifact uuid NOT NULL REFERENCES artifacts ON DELETE CASCADE,
      version integer NOT NULL, filename text NOT NULL, size bigint NOT NULL,
      storage_key uuid NOT NULL, note text NOT NULL DEFAULT '',
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (artifact, version)
    );
    CREATE TABLE IF NOT EXISTS shares (
      artifact uuid NOT NULL, version integer NOT NULL, digest text UNIQUE NOT NULL,
      expires timestamptz NOT NULL, PRIMARY KEY (artifact, version),
      FOREIGN KEY (artifact, version) REFERENCES versions ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS threads (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      artifact uuid NOT NULL, version integer NOT NULL,
      anchor jsonb, resolved boolean NOT NULL DEFAULT false,
      created timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (artifact, version) REFERENCES versions ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS thread_artifact ON threads(artifact);
    CREATE TABLE IF NOT EXISTS messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thread uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      author uuid NOT NULL REFERENCES users, agent text,
      body text NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS message_thread ON messages(thread);
    ALTER TABLE shares ADD COLUMN IF NOT EXISTS allow_comments boolean NOT NULL DEFAULT false;
    ALTER TABLE shares ADD COLUMN IF NOT EXISTS review_id uuid NOT NULL DEFAULT gen_random_uuid();
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS review_id uuid;
    CREATE INDEX IF NOT EXISTS thread_review ON threads(review_id) WHERE review_id IS NOT NULL;
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS intent text NOT NULL DEFAULT 'comment';
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal';
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS resolved_version integer;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS guest_name text;
    ALTER TABLE messages ALTER COLUMN author DROP NOT NULL;
    ALTER TABLE credentials ADD COLUMN IF NOT EXISTS last_used timestamptz;
    ALTER TABLE versions ADD COLUMN IF NOT EXISTS published_by uuid REFERENCES users;
    ALTER TABLE versions ADD COLUMN IF NOT EXISTS agent text;
    -- Prior to v0.3 only an owner could create a revision. Agent labels were not recorded.
    UPDATE versions v SET published_by=a.author FROM artifacts a
      WHERE a.id=v.artifact AND v.published_by IS NULL;
    ALTER TABLE versions ALTER COLUMN published_by SET NOT NULL;
    CREATE TABLE IF NOT EXISTS artifact_editors (
      artifact uuid NOT NULL REFERENCES artifacts ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
      PRIMARY KEY (artifact, user_id)
    );
    CREATE INDEX IF NOT EXISTS editor_files ON artifact_editors(user_id, artifact);
    CREATE TABLE IF NOT EXISTS artifact_memory (
      artifact uuid NOT NULL, revision integer NOT NULL CHECK (revision > 0),
      version integer NOT NULL,
      purpose text NOT NULL, constraints text NOT NULL,
      decisions jsonb NOT NULL, sources text NOT NULL,
      author uuid NOT NULL REFERENCES users, agent text,
      created timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (artifact, revision),
      FOREIGN KEY (artifact, version) REFERENCES versions ON DELETE CASCADE
    );
    DELETE FROM credentials WHERE expires <= now();
    DELETE FROM invites WHERE expires <= now();
    DELETE FROM shares WHERE expires <= now();
  `);
}
