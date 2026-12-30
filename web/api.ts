export interface User {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  maxBytes: number;
}
export interface Revision {
  filename: string;
  size: number;
  version: number;
  created: string;
  note: string;
  shared_until: string | null;
  allow_comments?: boolean;
}
export interface Item {
  id: string;
  url: string;
  title: string;
  name: string;
  author: string;
  can_edit: boolean;
  updated: string;
  visibility: "workspace" | "private";
  filename: string;
  size: number;
  version: number;
  open: number;
}
export interface Artifact extends Item {
  versions: (Revision & { publisher: string; published_by: string; agent: string | null })[];
}
export type Point = {
  x: number;
  y: number;
  path?: number[];
  tag?: string;
  dx?: number;
  dy?: number;
  quote?: string;
  selector?: string;
  label?: string;
  width?: number;
  height?: number;
  viewport?: { width: number; height: number; scrollX: number; scrollY: number };
};
export type Anchor =
  | Point
  | { points: Point[] }
  | { seconds: number }
  | { line: number; quote?: string }
  | { page: number }
  | { quote: string; offset?: number };
export const intents = {
  comment: "Comment",
  change: "Change",
  fix: "Fix",
  question: "Question",
  approve: "Approval",
};
export const priorities = {
  normal: "Normal",
  suggestion: "Suggestion",
  important: "Important",
  blocking: "Blocking",
};
export type Feedback = { intent: keyof typeof intents; priority: keyof typeof priorities };
export interface Message {
  id: string;
  name: string;
  body: string;
  created: string;
  agent: string | null;
  guest: boolean;
}
export interface Thread extends Feedback {
  guest_thread: boolean;
  resolved_version: number | null;
  id: string;
  version: number;
  resolved: boolean;
  anchor: Anchor | null;
  messages: Message[];
}
export const fragment = new URLSearchParams(location.hash.slice(1));
export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request(path: string, method = "GET", data?: object, signal?: AbortSignal) {
  const headers = new Headers({ "X-Artifacts": "web" });
  if (path.startsWith("/shared/")) headers.set("X-Artifact-Link", fragment.get("key") || "");
  if (data && !(data instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch("/api" + path, {
    method,
    headers,
    signal,
    body: data instanceof FormData ? data : JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new RequestError(response.status, error.error || "Could not complete your request.");
  }
  return response;
}
export async function api<T = unknown>(path: string, method?: string, data?: object): Promise<T> {
  return (await request(path, method, data)).json();
}
export const post = <T = unknown>(path: string, data?: object) => api<T>(path, "POST", data);

export function isLocalUrl(url: string) {
  const host = new URL(url).hostname.replace(/\.$/, "");
  return (
    ["localhost", "0.0.0.0", "[::1]"].includes(host) ||
    host.endsWith(".localhost") ||
    /^127(\.\d+){3}$/.test(host)
  );
}

export function ago(date: string) {
  const minutes = (Date.now() - new Date(date).getTime()) / 60000;
  if (minutes < 1) return "Just now";
  if (minutes < 60) return Math.floor(minutes) + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  if (minutes < 10080) return Math.floor(minutes / 1440) + "d ago";
  return new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1048576).toFixed(1) + " MB";
}
export const ext = (name: string) => name.split(".").pop()!.toLowerCase();
export function kind(name: string) {
  const type = ext(name);
  if (["html", "htm"].includes(type)) return "HTML";
  if (["jpg", "jpeg", "webp", "svg", "gif", "png", "avif", "bmp"].includes(type)) return "Image";
  if (["mp4", "webm", "mov", "m4v", "ogv"].includes(type)) return "Video";
  if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(type)) return "Audio";
  if (["md", "markdown"].includes(type)) return "Markdown";
  if (["csv", "tsv"].includes(type)) return "Table";
  if (type === "pdf") return "PDF";
  if (
    [
      "txt",
      "json",
      "log",
      "css",
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "rs",
      "sql",
      "go",
      "java",
      "xml",
      "yaml",
      "yml",
      "sh",
      "rb",
      "toml",
      "c",
      "cpp",
      "php",
    ].includes(type)
  )
    return "Text";
  return "File";
}
export function mime(name: string) {
  const known: Record<string, string> = {
    svg: "image/svg+xml",
    jpg: "image/jpeg",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    mov: "video/quicktime",
    m4v: "video/mp4",
    ogv: "video/ogg",
    pdf: "application/pdf",
  };
  return known[ext(name)] || kind(name).toLowerCase() + "/" + ext(name);
}
export function anchorName(anchor: Anchor | null) {
  if (!anchor) return "";
  if ("seconds" in anchor)
    return Math.floor(anchor.seconds / 60) + ":" + String(Math.floor(anchor.seconds % 60)).padStart(2, "0");
  if ("line" in anchor) return "Line " + anchor.line;
  if ("page" in anchor) return "Page " + anchor.page;
  if ("points" in anchor) return anchor.points.length + " pins";
  if ("quote" in anchor && anchor.quote) return "Quote";
  if ("width" in anchor && anchor.width) return "Area";
  return "Pin";
}
