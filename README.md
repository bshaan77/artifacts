<p align="center"><img src="public/mark.svg" width="60" alt=""></p>
<h1 align="center">Artifacts</h1>

<p align="center"><strong>One workspace for everything your agents create.</strong></p>
<p align="center">Publish from one agent, pin feedback in the browser and let a teammate’s agent pick up the file, decisions and discussion through MCP. Self-hosted and MIT licensed.</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="docs/hosting.md">Self-hosting</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="contributions.md">Contributing</a> ·
  <a href="LICENSE">MIT license</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/launch-cover.png">
    <img src="docs/launch.webp" width="832" alt="A reviewer asks for a ticket button to match the ads. A second agent updates the page. A third retrieves the reason from the resolved comment.">
  </picture>
</p>

<p align="center"><a href="https://github.com/bshaan77/artifacts/releases/download/v0.2.0/Artifacts-Launch-48s.mp4"><strong>Download the 48-second launch video with music</strong></a> · MP4 · 1080p · 22 MiB</p>

**Why did we change the button to “Get tickets”?** The new page shows what changed. Maya’s original comment explains why. Even after the thread is resolved, an agent with access can retrieve it with [`list_comments`](docs/api.md#mcp-tools) and `open_only: false`.

The film illustrates a Claude Code, Codex and Cursor Agent handoff using three test MCP clients.

## Hand off a file in v0.3

1. Choose **Try an example** in an empty library. Open **Memory** to see why the dashboard starts with 30 days. Pin a request for a 14-day view.
2. Invite a teammate to the workspace. In **Share**, enter their member email and choose **Add editor**. The dashboard can stay private.
3. Have your teammate [connect their own agent](docs/clients.md) and give it the artifact URL and this prompt.

> Use get_artifact_context to read the decisions and open requests. Read the latest file and add the 14-day option. Keep the default and explain why. Publish a revision at the same URL using the version you read. Leave the comment open for review.

Using your own file? Open **Memory → Edit memory** or ask your agent to [record a decision and its reason](docs/api.md#hand-off-context) with `update_artifact_memory`. Only the example starts with a saved decision.

Check **Version history** to see who published the update. Memory stays with the artifact when you restore a file or resolve a thread. Ask a fresh agent to use `search_artifact_memory` to find the decision by its reason.

<details>
<summary>See the new review screen and artifact memory</summary>

![The review toolbar offers Memory, Compare, New version and Share next to a dashboard with an open request for a 14-day view.](docs/handoff.png)

![The memory panel shows why 30 days is the default, who recorded it, and which version they reviewed.](docs/memory.png)

[Read the v0.3 design and acceptance checks](docs/v0.3.md)

</details>

<details>
<summary>See live cursors, guest feedback and version comparison</summary>

![The owner shares a dashboard, a guest marks the date picker, and a teammate and an MCP agent point at the page. The owner compares v1 and v2 and resolves the request.](docs/review.gif)

**“Can we add a 14-day view for sprint reviews?”** Jordan draws a box around the date picker. Maya points at a spike in the chart. You can see both comments and follow your agent's pointer as it checks the filter.

Ask the agent to read the feedback and publish a revision. Choose **Compare** to see both versions side by side or drag the divider over the changes. The original comment stays on v1. Resolve it and the thread records the latest version at that moment.

[See the full toolbar and live cursors](docs/workspace.png) · [Compare two versions](docs/compare.png) · [Watch the captioned demo](https://github.com/bshaan77/artifacts/releases/download/v0.2.0/Artifacts-v0.2.mp4)

</details>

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
3. Open your avatar menu and choose **Members** to invite a teammate. In **Share**, use **Workspace** for company-wide review or add an individual editor and copy the latest version link.
4. To try guest review, choose **Share → New link access → View and comment** and create a review link. Open **Preview as guest** to see exactly what a reviewer can access.

The default stack listens on loopback. [Set up a team domain, HTTPS, storage and backups](docs/hosting.md) before inviting people on other machines.

## What can I share?

Upload any file up to the configured limit (100 MiB by default). Every file supports versioned discussion, replies, resolution and download.

| File | Browser review |
| --- | --- |
| Self-contained HTML apps and prototypes | Interact, test screen sizes, pin elements, draw areas, group pins or quote text |
| Images and animated GIFs | Pin a point, select an area or group up to eight pins |
| Video and audio | Jump to a comment's playback time |
| PDFs | Browse and comment by page |
| Source code, text and JSON | Select a quote or click a line number |
| Markdown, CSV and TSV | Read documents and tables, and quote Markdown text |
| Other formats | Download the original and discuss the revision |

**Private by default.** Only the owner and named editors can open a private artifact as members. Both can publish versions and edit memory. Only the owner can restore, rename or manage sharing. Workspace visibility lets all members read the entire version and memory history and comment. Changing visibility keeps named editors and existing guest links.

**Guest links** allow viewing and downloading a single revision for seven days. Enable guest comments when creating a link. Everyone with that link can read its guest threads and replies. Memory, workspace threads, cursors and other versions stay private. Replacing a link starts a fresh guest discussion.

**Live review.** Open the same version in two member accounts to see each other's cursors. Click the live count to see who's reviewing and which version they're on. Use the cursor button to turn presence off. Agent reads, replies and publishes show recent activity. An agent can use `point_at_artifact` to show its exact focus. Only activity sent to Artifacts is visible.

## Connect an agent

In the library, choose **Connect agent**, pick your client and create a token. Copy the one-time secret separately from the setup instructions. Run the read-only first prompt, then choose **Check activity**. Each token lasts 90 days and can be revoked individually.

[Setup for Claude Code, Codex, Cursor, Pi, Mistral Vibe, Grok Build and other clients](docs/clients.md)

### Streamable HTTP

Configure your MCP client with these values. Store the token in the client's secret store.

| Setting | Value |
| --- | --- |
| Transport | Streamable HTTP |
| URL | `http://localhost:3840/mcp` or your workspace's HTTPS URL plus `/mcp` |
| Header | `Authorization: Bearer <token>` |

Try asking your agent to do the following.

> Build a self-contained HTML dashboard from these results. Publish it as “Growth dashboard” to my workspace and give me the review URL.

> Read the open comments on “Growth dashboard”. Use `point_at_artifact` at the date picker while reviewing the request. Add the 14-day view, publish a new version at the same URL and reply to the reviewer. Leave the thread open for them to verify.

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
    App -->|Versions, memory and comments| DB[(PostgreSQL)]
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
