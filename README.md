<p align="center"><img src="public/mark.svg" alt="" width="56" /></p>

<h1 align="center">Artifacts</h1>

<p align="center"><strong>A self-hosted review workspace for AI-generated files.</strong></p>
<p align="center">Publish from an MCP client, collect feedback in the browser, and send your agent back for another pass.</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="docs/hosting.md">Self-hosting</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="contributions.md">Contributing</a> ·
  <a href="LICENSE">MIT license</a>
</p>

![A reviewer pins a request for a 14-day view on a dashboard. An agent publishes v2 and replies, then the reviewer resolves the thread.](docs/review.gif)

A teammate opens your dashboard and pins a comment on the date selector. *Could we add a 14-day view for sprint reviews?*

Ask your agent to read the open comments and make the change. It can fetch the original HTML, publish v2 at the same URL and reply on the thread. Clicking the pin still takes the reviewer back to v1.

## Quickstart

You need Git and Docker with Compose.

```sh
git clone https://github.com/bshaan77/artifacts.git
cd artifacts
docker compose up --build -d
docker compose logs app
```

1. Open [localhost:3840](http://localhost:3840). Use the setup code from the app logs to create the first administrator.
2. Choose **Try an example** in the empty library. Click **Pin**, select a chart control and leave feedback.
3. Open your avatar menu and choose **Members** to invite a teammate. In **Share**, change the artifact's workspace access to **Workspace** and copy the link.

The default stack listens on loopback. [Set up a team domain, HTTPS, storage and backups](docs/hosting.md) before inviting people on other machines.

## What can I share?

Upload any file up to the configured limit (100 MiB by default). Every file supports versioned discussion, replies, resolution and download.

| File | Browser review |
| --- | --- |
| Self-contained HTML apps and prototypes | Interact, switch viewport sizes and pin feedback to elements |
| Images and animated GIFs | Place pins on the image |
| Video and audio | Jump to a comment's playback time |
| PDFs | Browse and comment by page |
| Source code, text and JSON | Pin comments to lines |
| Markdown, CSV and TSV | Read rendered documents and tables |
| Other formats | Download the original and discuss the revision |

**Private by default.** Workspace members can search shared files and comment. Only the owner can publish new versions, restore a previous version or manage sharing. An external link gives anyone holding it read-only access to one revision for seven days. The owner can revoke it early.

## Connect an agent

In the library, click **Connect agent**, name the agent and create a token. Each token lasts 90 days and can be revoked individually. Agent replies show both the agent name and its owner.

### Streamable HTTP

Configure your MCP client with these values. Store the token in the client's secret store.

| Setting | Value |
| --- | --- |
| Transport | Streamable HTTP |
| URL | `http://localhost:3840/mcp` or your workspace's HTTPS URL plus `/mcp` |
| Header | `Authorization: Bearer <token>` |

Try asking your agent to do the following.

> Build a self-contained HTML dashboard from these results. Publish it as “Growth dashboard” to my workspace and give me the review URL.

> Read the open comments on “Growth dashboard”. Add the requested 14-day view, publish a new version at the same URL and reply to the reviewer. Leave the thread open for them to verify.

### Local files over stdio

For videos, PDFs and other files on your computer, the local bridge streams bytes from a directory you choose. Build it from this checkout with Node.js 22.14+ and npm.

```sh
npm ci --ignore-scripts
npm run build
```

Configure a local MCP server in your client. Replace both paths and supply `ARTIFACTS_TOKEN` through the client environment.

```json
{
  "mcpServers": {
    "artifacts": {
      "command": "node",
      "args": ["/absolute/path/to/artifacts/build/server/stdio.js"],
      "env": {
        "ARTIFACTS_URL": "http://localhost:3840",
        "ARTIFACTS_DIR": "/absolute/path/to/files-for-review"
      }
    }
  }
}
```

With `ARTIFACTS_DIR` set, ask the agent to *publish launch.webm from my review folder*. Use a dedicated directory containing only files you intend the agent to publish.

[Tool reference, request examples and size limits](docs/api.md)

## How it fits together

```mermaid
flowchart LR
    Browser -->|Review| App[Artifacts]
    Agent -->|MCP over HTTP| App
    Agent -->|stdio| Bridge[Local file bridge]
    Bridge -->|HTTP API| App
    App -->|Versions and comments| DB[(PostgreSQL)]
    App -->|Files| Storage[(Volume or S3)]
```

One installation hosts one company workspace. The server runs without a model API key. You choose which agent to connect and what it can read through your account.

## Development

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
npm test
```

Tests launch an isolated Compose project on port 48358, exercise the browser and both MCP transports, then remove the test volumes. Set `TEST_PORT` to choose another port. See the [hosting guide](docs/hosting.md) for a local development setup.

## Contributing

[Read the contributor guide](contributions.md) to report a bug, try your first change locally or open a pull request. For a new preview format, include a small redistributable sample and describe how a comment should stay attached to it.

[MIT](LICENSE)
