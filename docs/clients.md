# Connect an MCP client

In the library, choose **Connect agent**. Pick a client, name the agent and select **Create token**. The app shows the token once. **Copy setup** copies a recipe for the workspace you’re viewing. **Copy prompt** copies a read-only first request. Neither includes the token.

Each token inherits your access to files, discussions and memory. Other people can see the agent name alongside yours on revisions and comments. Use a separate token for each client. A teammate should create their own token after you give them access to the artifact. Tokens expire after 90 days. Use **Revoke** to remove one sooner.

## Before you connect

- These examples assume a local workspace at `http://localhost:3840`. Localhost points at the machine or container running the client. For another computer or hosted runner, use the workspace’s reachable [HTTPS origin](hosting.md#team-access). Append `/mcp` for Streamable HTTP. The local bridge takes the origin alone.
- Provide the raw token to the client’s launch environment as `ARTIFACTS_TOKEN`, or `ARTIFACTS_AUTH` for Cursor. Keep the value out of URLs, prompts, shell history and config files. For a temporary Bash session, run `read -rs -p 'Artifacts token: ' ARTIFACTS_TOKEN && export ARTIFACTS_TOKEN`, paste the token at the hidden prompt, then start the client from that shell. Use the corresponding variable name for Cursor.
- Pick one recipe. Preserve your other server entries, leave variable references intact and restart the client. Review the server address before accepting a trust prompt. These recipes follow the linked client documentation. Verify your installed version with the [activity check](#check-activity).

## Claude Code

Merge this into `.mcp.json` at your project root. [Claude Code expands variables in HTTP headers](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json).

```json
{
  "mcpServers": {
    "artifacts": {
      "type": "http",
      "url": "http://localhost:3840/mcp",
      "headers": { "Authorization": "Bearer ${ARTIFACTS_TOKEN}" }
    }
  }
}
```

## Codex

Run this in your terminal with the [Codex CLI](https://developers.openai.com/codex/mcp/). Use the [stdio recipe](#local-files-over-stdio) instead to upload local files by path.

```sh
codex mcp add artifacts --url "http://localhost:3840/mcp" --bearer-token-env-var ARTIFACTS_TOKEN
```

## Cursor

Merge this into `~/.cursor/mcp.json` for the local editor. Make sure the editor process inherits `ARTIFACTS_AUTH`. [Cursor’s MCP configuration](https://cursor.com/docs/context/mcp) uses the `env:` prefix.

```json
{
  "mcpServers": {
    "artifacts": {
      "url": "http://localhost:3840/mcp",
      "headers": { "Authorization": "Bearer ${env:ARTIFACTS_AUTH}" }
    }
  }
}
```

## Pi

For [Pi with built-in MCP](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md), merge the [Claude Code JSON](#claude-code) into `~/.pi/agent/mcp.json` or run this command.

```sh
pi mcp add artifacts --url "http://localhost:3840/mcp" --bearer-token-env-var ARTIFACTS_TOKEN
```

If your Pi version lacks MCP, upgrade or review the third-party [pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter). If compatible and trusted, install it with `pi install npm:pi-mcp-adapter`. Merge the same JSON into `~/.config/mcp/mcp.json`, restart Pi and check the server with `/mcp-adapter setup`. This extension replaces Pi’s built-in MCP handling when present. See its [configuration](https://github.com/nicobailon/pi-mcp-adapter/blob/main/docs/configuration.md) and [authentication](https://github.com/nicobailon/pi-mcp-adapter/blob/main/docs/auth.md) guides.

## Mistral Vibe

Add this to [`~/.vibe/config.toml`](https://docs.mistral.ai/vibe/code/cli/configuration). Remove an empty `mcp_servers = []` entry if present. [Static authentication](https://docs.mistral.ai/vibe/code/cli/configuration-reference) sends the bearer header by default.

```toml
[[mcp_servers]]
name = "artifacts"
transport = "streamable-http"
url = "http://localhost:3840/mcp"
[mcp_servers.auth]
type = "static"
api_key_env = "ARTIFACTS_TOKEN"
```

## Grok Build

For the [terminal UI](https://docs.grok.com/build/features/mcp-servers), add this to `~/.grok/config.toml`. For the [Agents Window](https://docs.grok.com/build/agents-window/mcp), follow the [Cursor recipe](#cursor).

```toml
[mcp_servers.artifacts]
url = "http://localhost:3840/mcp"
headers = { Authorization = "Bearer ${ARTIFACTS_TOKEN}" }
```

## Other MCP clients

Choose **Streamable HTTP**, enter `http://localhost:3840/mcp` or the HTTPS equivalent and configure `Authorization: Bearer <token>` through the client’s secret store. If your client can’t supply a bearer header, use the stdio bridge below. A client limited to OAuth or legacy SSE needs an adapter that can handle Streamable HTTP with a bearer token.

## Local files over stdio

The bridge runs on the client machine and uses the Artifacts API. In a checkout of this repository with Node.js 22.14 or later, build it once.

```sh
npm ci --ignore-scripts
npm run build
```

For [Codex](https://developers.openai.com/codex/mcp/), put this in `~/.codex/config.toml`. Replace both paths and set `ARTIFACTS_TOKEN` in the client environment. The `env_vars` list passes that variable to the bridge.

```toml
[mcp_servers.artifacts]
command = "node"
args = ["/path/to/artifacts/build/server/stdio.js"]
env_vars = ["ARTIFACTS_TOKEN"]
env = { ARTIFACTS_URL = "http://localhost:3840", ARTIFACTS_DIR = "/path/to/files-for-review" }
```

For clients using `mcpServers` JSON, choose **Local files (stdio)** in **Connect agent**. See the [JSON example](../README.md#local-files-over-stdio) and explicitly forward `ARTIFACTS_TOKEN` through your client’s secure environment settings. Omit `ARTIFACTS_DIR` to disable `publish_file`. When enabled, use a dedicated folder containing only files you intend to publish.

## Check activity

Ask your client to run this first prompt.

> Call search_artifacts with query "growth". Report only the number of results on the first page. Make no changes.

Even an empty result is a successful search. Return to **Connect agent** and select **Check activity**. Look for **Last used** on that token. The timestamp records successful API calls at most once a minute. It cannot identify the client or prove a connection is still open. Creating a token, listing tools and failed requests do not count. Activity tracking starts in v0.3, so older tokens show **Never used** until their first successful call after the upgrade.

If the token still shows **Never used**, confirm the client actually called the tool, can reach the server and inherited the variable. Check that a reverse proxy forwards the Authorization header. If you lose the token, revoke it, create a new one and restart the client.

[Tool reference and examples](api.md)
