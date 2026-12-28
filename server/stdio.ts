import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { makeServer } from "./tools.js";

const token = process.env.ARTIFACTS_TOKEN;
if (!token) throw Error("Set ARTIFACTS_TOKEN to an access token created in Connect agent.");
const base = new URL(process.env.ARTIFACTS_URL || "http://localhost:3840");
if (base.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) {
  throw Error("Use HTTPS for remote workspaces.");
}
await makeServer(base.origin, token, process.env.ARTIFACTS_DIR).connect(new StdioServerTransport());
