# Contributing to Artifacts

A useful first contribution can be as small as fixing a setup step, sharing a tiny file that reproduces a preview bug, or adding a test for a misplaced comment. Pick a workflow you can try yourself.

## Report a problem or propose a change

[Search existing issues](https://github.com/bshaan77/artifacts/issues) first. If someone else reported the same problem, add any new reproduction steps to that thread.

- **Bug reports** should include what you expected, what happened, and the shortest steps that reproduce it. Mention the Artifacts commit or version and the browser or MCP client you used. For an upload problem, include the file type, approximate size and upload method.
- **Feature requests** should describe who needs the change and what they are trying to do. For a larger change, such as a new storage backend or a change to sharing permissions, open an issue early so others can weigh in before you build it.
- **Small fixes** can go straight to a pull request.

Use synthetic files and examples that you have permission to share. Remove tokens, setup codes, invitation links, private file URLs and customer data from logs and screenshots. Keep sensitive security details out of public issues and pull requests.

## Run a workspace locally

[Fork the repository](https://github.com/bshaan77/artifacts/fork), clone your fork and start a branch from an up-to-date `main`. Replace `YOUR-USERNAME` with your GitHub username.

```sh
git clone https://github.com/YOUR-USERNAME/artifacts.git
cd artifacts
git switch -c improve-preview
docker compose up --build -d --wait
docker compose logs app
```

Use the setup code from the app logs at [localhost:3840](http://localhost:3840). Choose **Try an example** in the empty library. Click **Pin**, select a control in the dashboard, write a comment and resize your browser. This gives you a quick way to check whether the pin still points to the right place.

Run `docker compose up --build -d --wait` again after source changes. Stop the stack with `docker compose down`. Compose keeps the workspace data for your next session. For a separate Node and PostgreSQL setup, see [local development](docs/hosting.md#local-development).

## Find the relevant code

| If you’re working on | Start here |
| --- | --- |
| File detection and previews | [File types](web/api.ts) and [preview components](web/preview.tsx) |
| Live cursors and change notifications | [Event stream](server/live.ts) and [browser presence](web/presence.tsx) |
| Pinned comments and discussion | [Annotation tools](web/markup.tsx), [HTML anchors](web/anchors.js) and [review screen](web/review.tsx) |
| Uploads, revisions and sharing | [Artifact routes](server/artifacts.ts) and [storage](server/storage.ts) |
| MCP tools and local files | [Tool definitions](server/tools.ts), [stdio bridge](server/stdio.ts) and [API reference](docs/api.md) |
| Memory and editing rights | [Memory API](server/memory.ts), [permissions](server/access.ts), [review UI](web/memory.tsx) and [handoff tests](tests/handoff.mjs) |
| Connecting agents | [Client setup](web/connect.tsx) and [client guide](docs/clients.md) |
| Accounts and invitations | [Account UI](web/account.tsx) and [authentication](server/auth.ts) |

## Check your changes

For code changes, use Node.js 22.14 or later, npm and Docker with Compose. Start Docker before running the tests. The suite builds its own workspace and uses a local test client for MCP.

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
npm test
```

Use `npm run check` for a quick TypeScript check. Run `npm run build` again after edits because the tests use the compiled server and stdio bridge. On Linux, `npx playwright install --with-deps chromium` also installs browser dependencies. If port 48358 is busy, set `TEST_PORT` to another free port.

Choose checks that fit the change.

- For **previews**, include a small redistributable sample. Show how to place a comment and find it after reopening the file. For a new format, describe what the comment attaches to, such as a page, line or timestamp.
- For **revisions and comments**, publish a second version. Check that the stable URL opens the latest version and an earlier thread still points to the revision it reviewed.
- For **MCP tools**, include a sample call and expected result. Check both HTTP and stdio when the tool is shared across transports.
- For **bug fixes**, add a regression case when practical. See the [review workflow](tests/review.test.mjs) and [storage test](tests/storage.test.mjs) for examples.
- For **documentation**, check the rendered Markdown, follow the links and try any commands you changed.

## Open a pull request

Commit your changes, push the branch to your fork and [open a pull request](https://github.com/bshaan77/artifacts/compare) against `bshaan77/artifacts` on `main`.

Keep the change focused on one problem. Link a related issue if there is one. Explain what changed for the person using Artifacts, list the checks you ran and flag anything you couldn’t verify. A before-and-after screenshot helps with visual changes. If the change affects existing installations, include upgrade steps in the [hosting guide](docs/hosting.md).
