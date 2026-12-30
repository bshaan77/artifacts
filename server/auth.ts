import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Router, type Request, type Response, type NextFunction } from "express";
import { rateLimit } from "express-rate-limit";
import { parseCookie } from "cookie";
import { z } from "zod";
import { db, hash, secret, HttpError, transaction, origin, maxBytes } from "./db.js";

import { disconnect, notify } from "./live.js";

export interface User {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  agent: string | null;
}
declare global {
  namespace Express {
    interface Locals {
      user: User;
      sessionExpiry: Date;
    }
  }
}

const derive = promisify(scrypt);
const sessionCookie = "artifacts_session";
const secure = origin.startsWith("https:");
const bootstrap = randomBytes(12).toString("hex");
const loginSchema = z.object({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(256),
});

async function hasAdmin() {
  return !!(await db.query("SELECT 1 FROM users LIMIT 1")).rowCount;
}
export async function setupHint() {
  if (!(await hasAdmin())) console.log("First-run setup code:", bootstrap);
}

async function signIn(res: Response, userId: string) {
  const session = secret();
  await db.query(
    `INSERT INTO credentials(user_id,digest,expires)
    VALUES ($1,$2,now()+interval '14 days')`,
    [userId, hash(session)],
  );
  res.cookie(sessionCookie, session, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: 14 * 86400_000,
  });
  res.json({ ok: true });
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const bearer = req.get("Authorization");
  const token = bearer
    ? bearer.match(/^Bearer (.+)$/i)?.[1]
    : parseCookie(req.headers.cookie || "")[sessionCookie];
  if (token) {
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email, u.admin, c.label AS agent, c.expires, c.id AS credential, c.last_used
      FROM credentials c JOIN users u ON c.user_id=u.id
      WHERE digest=$1 AND expires>now() AND active AND (label IS NOT NULL)=$2`,
      [hash(token), !!bearer],
    );
    if (rows[0]) {
      const { expires, credential, last_used, ...user } = rows[0];
      // Both MCP transports ultimately call this API. Discovery and failed requests don't count.
      if (
        user.agent &&
        req.baseUrl === "/api/artifacts" &&
        (!last_used || Date.now() - last_used.getTime() >= 60_000)
      ) {
        res.once("finish", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            void db
              .query(
                `UPDATE credentials SET last_used=now() WHERE id=$1
               AND (last_used IS NULL OR last_used <= now() - interval '1 minute')`,
                [credential],
              )
              .catch(() => console.warn("Could not record token activity"));
          }
        });
      }
      res.locals.sessionExpiry = expires;
      res.locals.user = user;
      return next();
    }
  }
  throw new HttpError(401, "Sign in or provide a valid access token.");
}

export const auth = Router();
const limit = rateLimit({
  windowMs: 60000,
  limit: 20,
  skipSuccessfulRequests: true,
  handler: (_req, res) => res.status(429).json({ error: "Please retry in one minute." }),
});

auth.get("/setup", async (_req, res) => res.json({ setup: !(await hasAdmin()) }));
auth.post("/register", limit, async (req, res) => {
  const { email, name, password, code } = loginSchema
    .extend({
      name: z.string().trim().min(1).max(64),
      code: z.string().trim().min(1),
    })
    .parse(req.body);
  const salt = secret();
  const key = (await derive(password, salt, 64)) as Buffer;
  const id = await transaction(async (client) => {
    await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const first = !(await client.query("SELECT 1 FROM users LIMIT 1")).rowCount;
    if (first) {
      if (code !== bootstrap) throw new HttpError(403, "Check the setup code in your server logs.");
    } else {
      const invite = await client.query("DELETE FROM invites WHERE digest=$1 AND expires>now()", [
        hash(code),
      ]);
      if (!invite.rowCount) throw new HttpError(403, "This invitation has expired or was already used.");
    }
    const user = await client.query(
      `INSERT INTO users(name,email,password,admin)
      VALUES ($1,$2,$3,$4) RETURNING id`,
      [name, email, salt + "." + key.toString("hex"), first],
    );
    return user.rows[0].id;
  });
  await signIn(res, id);
});
auth.post("/login", limit, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = (await db.query("SELECT id,password FROM users WHERE email=$1 AND active", [email])).rows[0];
  const [salt, digest] = (user?.password || "missing.").split(".");
  const key = (await derive(password, salt, 64)) as Buffer;
  if (!user || !timingSafeEqual(Buffer.from(digest, "hex"), key)) {
    throw new HttpError(401, "Check your email and password.");
  }
  await signIn(res, user.id);
});

auth.use(authenticate);
auth.get("/me", (_req, res) => res.json({ ...res.locals.user, maxBytes }));
auth.use((_req, res, next) => {
  if (res.locals.user.agent) throw new HttpError(403, "A browser session is required.");
  next();
});
auth.post("/logout", async (req, res) => {
  const cookie = parseCookie(req.headers.cookie || "")[sessionCookie];
  await db.query("DELETE FROM credentials WHERE digest=$1", [hash(cookie!)]);
  disconnect("sessions/" + res.locals.user.id);
  res.clearCookie(sessionCookie);
  res.json({ ok: true });
});

auth.get("/tokens", async (_req, res) => {
  res.json(
    (
      await db.query(
        `SELECT id,label,expires,last_used FROM credentials
    WHERE user_id=$1 AND label IS NOT NULL AND expires>now() ORDER BY created DESC`,
        [res.locals.user.id],
      )
    ).rows,
  );
});
auth.post("/tokens", async (req, res) => {
  const label = z.string().trim().min(1).max(64).parse(req.body.label);
  const token = "art_" + secret();
  const result = await db.query(
    `INSERT INTO credentials(user_id,digest,label,expires)
    VALUES ($1,$2,$3,now()+interval '90 days') RETURNING id`,
    [res.locals.user.id, hash(token), label],
  );
  res.json({ id: result.rows[0].id, token });
});
auth.delete("/tokens/:id", async (req, res) => {
  await db.query("DELETE FROM credentials WHERE user_id=$1 AND id=$2 AND label IS NOT NULL", [
    res.locals.user.id,
    z.uuid().parse(req.params.id),
  ]);
  res.json({ ok: true });
});

auth.use((_req, res, next) => {
  if (!res.locals.user.admin) throw new HttpError(403, "Admin access required.");
  next();
});
auth.get("/team", async (_req, res) => {
  const members = await db.query("SELECT id,name,email,active,admin FROM users ORDER BY name");
  const invites = await db.query("SELECT id,expires FROM invites WHERE expires>now() ORDER BY expires DESC");
  res.json({ members: members.rows, invites: invites.rows });
});
auth.post("/invites", async (_req, res) => {
  const code = secret();
  await db.query("INSERT INTO invites(digest,expires) VALUES ($1,now()+interval '48 hours')", [hash(code)]);
  res.json({ url: origin + "/#invite=" + code });
});
auth.delete("/invites/:id", async (req, res) => {
  await db.query("DELETE FROM invites WHERE id=$1", [z.uuid().parse(req.params.id)]);
  res.json({ ok: true });
});
auth.patch("/members/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id).toLowerCase();
  const active = z.boolean().parse(req.body.active);
  const removed = await transaction(async (client) => {
    const result = await client.query("UPDATE users SET active=$1 WHERE id=$2 AND NOT admin", [active, id]);
    if (!result.rowCount) throw new HttpError(400, "Choose a non-admin member.");
    if (!active) {
      await client.query("DELETE FROM credentials WHERE user_id=$1", [id]);
      return (await client.query("DELETE FROM artifact_editors WHERE user_id=$1 RETURNING artifact", [id]))
        .rows;
    }
    return [];
  });
  if (!active) disconnect("sessions/" + id);
  for (const { artifact } of removed) notify(artifact);
  res.json({ ok: true });
});
