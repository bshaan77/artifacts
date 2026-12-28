import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import multer from "multer";
import { ZodError } from "zod";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { db, HttpError, initialize, origin, port } from "./db.js";
import { auth, authenticate, setupHint } from "./auth.js";
import { artifacts, shared } from "./artifacts.js";
import { makeServer } from "./tools.js";

await initialize();
const app = express();
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "frame-src": ["'self'", "blob:"],
        "media-src": ["blob:"],
        "img-src": ["'self'", "data:", "blob:"],
        "upgrade-insecure-requests": null,
      },
    },
    referrerPolicy: { policy: "no-referrer" },
    strictTransportSecurity: origin.startsWith("https:"),
  }),
);
app.get("/health", async (_req, res) => {
  await db.query("SELECT 1");
  res.json({ ok: true });
});
app.use(["/api", "/mcp"], (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.get("Origin") && req.get("Origin") !== origin)
    throw new HttpError(403, "Check PUBLIC_URL on the server.");
  if (req.method !== "GET" && !req.get("Authorization") && req.get("X-Artifacts") !== "web") {
    throw new HttpError(403, "Missing request header.");
  }
  next();
});
app.post("/mcp", authenticate, express.json({ limit: "8mb" }), async (req, res) => {
  if (!res.locals.user.agent) throw new HttpError(401, "Provide a bearer token.");
  const server = makeServer("http://127.0.0.1:" + port, req.get("Authorization")!.slice(7));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_req, res) => res.sendStatus(405));

app.use("/api", express.json({ limit: "64kb" }), (req, _res, next) => {
  req.body ??= {};
  next();
});
app.use("/api/auth", auth);
app.use("/api/shared", shared);
app.use("/api/artifacts", artifacts);
app.use("/api", () => {
  throw new HttpError(404, "Unknown endpoint.");
});

// The outer frame has an opaque origin. Only accept the document from its parent.
// The inner frame inherits these restrictions and cannot access the application.
app.get("/frame", (_req, res) => {
  res.set(
    "Content-Security-Policy",
    [
      "sandbox allow-scripts",
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline'",
      "img-src data: blob:",
      "media-src data: blob:",
      "font-src data:",
      "frame-ancestors 'self'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; "),
  );
  res.type("html").send(`<!doctype html><meta charset="utf-8">
    <style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style>
    <iframe sandbox="allow-scripts"></iframe>
    <script>
      const inner = document.querySelector('iframe');
      window.onmessage = e => {
        if (e.source === parent) {
          if (typeof e.data === 'string' && !inner.hasAttribute('srcdoc')) inner.srcdoc = e.data;
          else if (typeof e.data === 'object') inner.contentWindow.postMessage(e.data, '*');
        } else if (e.source === inner.contentWindow && typeof e.data === 'object') {
          parent.postMessage(e.data, '*');
        }
      };
      parent.postMessage('artifacts:ready', '*');
    </script>`);
});
app.use(express.static("dist"));
app.get("/{*path}", (_req, res) => res.sendFile("index.html", { root: "dist" }));

const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    return res.status(400).json({ error: [issue.path.join("."), issue.message].filter(Boolean).join(": ") });
  }
  if (err instanceof multer.MulterError || err.type === "entity.too.large") {
    return res.status(413).json({ error: "Check file size and upload fields." });
  }
  if (err.code === "23505") return res.status(409).json({ error: "This entry already exists." });
  if (err.status === 400) return res.status(400).json({ error: "Invalid request." });
  console.error("Request failed", err.name, err.code);
  res.status(500).json({ error: "Server error. Check storage and database connectivity." });
};
app.use(handleError);
await setupHint();
app.listen(port, () => console.log("Artifacts running at", origin));
