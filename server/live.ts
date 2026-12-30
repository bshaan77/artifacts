import type { Response } from "express";

import type { User } from "./auth.js";
import { db, hash } from "./db.js";

// Files and threads always go through the normal access checks.
// Only authenticated document viewers receive transient pointer events.
const subscribers = new Map<string, Set<Response>>();

export function stream(res: Response, topics: string[], expires?: Date) {
  if (res.destroyed) return;
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  for (const topic of topics) {
    const listeners = subscribers.get(topic) ?? new Set<Response>();
    listeners.add(res);
    subscribers.set(topic, listeners);
  }
  res.write("data: ready\n\n");
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.writableNeedDrain) res.write(": keepalive\n\n");
  }, 15000);
  // Renew periodically so that credentials and membership are checked again.
  const lifetime = Math.min(120000, expires ? expires.getTime() - Date.now() : Infinity);
  const expiry = setTimeout(() => res.end(), lifetime);
  res.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    for (const topic of topics) {
      const listeners = subscribers.get(topic);
      listeners?.delete(res);
      if (!listeners?.size) subscribers.delete(topic);
    }
  });
}

// Skip a backed-up connection. The browser refreshes periodically and presence is transient.
export function notify(topic: string) {
  for (const res of subscribers.get(topic) ?? []) {
    if (!res.writableEnded && !res.writableNeedDrain) res.write("data: change\n\n");
  }
}

export async function changed(item: { id: string; author: string; visibility: string }) {
  notify(item.id);
  if (item.visibility === "workspace") return notify("workspace");
  notify("library/" + item.author);
  if (!subscribers.has("workspace")) return;
  try {
    const { rows } = await db.query("SELECT user_id FROM artifact_editors WHERE artifact=$1", [item.id]);
    for (const { user_id } of rows) notify("library/" + user_id);
  } catch {
    // The write already committed. Libraries also refresh periodically.
    console.warn("Could not notify editor libraries.");
  }
}

export function disconnect(topic: string, userId?: string) {
  for (const res of subscribers.get(topic) ?? []) {
    if (!userId || res.locals.user.id === userId) res.end();
  }
}

export function presence(id: string, user: User, version: number, activity: string, point?: object) {
  const name = user.agent || user.name;
  const key = user.agent ? hash(user.id + "/" + user.agent).slice(0, 32) : user.id;
  const event =
    "event: presence\ndata: " +
    JSON.stringify({ key, name, agent: !!user.agent, version, activity, point }) +
    "\n\n";
  for (const res of subscribers.get(id) ?? []) {
    if (res.writableEnded || res.writableNeedDrain || (!user.agent && user.id === res.locals.user.id))
      continue;
    res.write(event);
  }
}
