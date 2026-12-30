# Hosting Artifacts

## First start

Run `docker compose up --build -d` from the repository root. Check `docker compose ps` and `docker compose logs app`. On an empty database the app prints a random setup code. Use the latest code to create the first administrator. A restart rotates the code until the first account exists.

Compose starts a Node server and PostgreSQL 17. PostgreSQL accepts connections over a shared Unix socket and has networking disabled. Only the app and database should mount the socket volume. Keep the database in this configuration when using local trust authentication.

## Team access

Point an HTTPS reverse proxy on the same host at `127.0.0.1:3840`. Forward the original Host, Origin and Authorization headers. Set its body size limit above the largest file plus multipart overhead. Configure the exact external origin when starting the app.

```sh
PUBLIC_URL=https://artifacts.example.org docker compose up --build -d
```

Use a dedicated origin at the domain root. Keep the environment settings in your deployment manager for later updates. The app uses this URL to create share links, check browser origins and set secure cookies. Browser clients and MCP clients on other computers should use the external domain.

- **Members** in the avatar menu lets the administrator generate single-use invitations, revoke unused invitations and deactivate accounts. Each invitation lasts 48 hours. Deliver the link directly to the intended teammate.
- **Connect agent** creates a personal bearer token. An agent can read files, memory and discussions its account can access. It can publish versions and edit memory on files the account owns or edits. It can change visibility or restore versions only as the owner. Managing members, tokens, editor grants and public links requires a browser session. [Connection guide](clients.md).
- **Share** grants edit access to a named active member by email. Confirm the address directly with the teammate because members enter their own email at registration. Private access includes the owner and named editors. Workspace visibility adds all members as reviewers. Every member with access can read all prior memory and file revisions. Removing a grant leaves any workspace review rights intact. External links are independent. Changing workspace visibility leaves existing external links active. Revoke them on each shared revision when needed.
- **View and comment** is optional for each seven-day external link. Guest names are self-reported. Anyone holding the link can download the file, start threads and see every reply on that link, including agent replies. They cannot resolve threads or read internal discussions. Replacing or revoking the link removes guest access. The workspace keeps its review history.
- **Version history** lets an owner restore an old file as a new revision. A URL ending in `?v=2` opens a specific revision for a member. The base URL opens the latest revision.

Browser sessions expire after 14 days. Deactivating an account revokes its sessions, tokens and editor grants. Reactivating the account does not reinstate grants. This release uses local accounts with one administrator. It has no email delivery, password recovery flow, SSO, retention automation or per-team groups.

## Live collaboration

Run one app instance for live review. Server-sent events use the same origin and port as the app. Forward `X-Artifact-Link` and disable response buffering for paths ending in `/events`. Allow long-lived responses. The server sends 15-second heartbeats and renews streams after two minutes. Visible tabs also refresh every 30 seconds. Comments and versions persist in PostgreSQL. Presence is transient and local to one server process.

Open the same version in two member accounts and move over the preview to test cursors. The cursor icon toggles sending and displaying presence in this browser. The preview sends positions and element geometry. Typing and other windows are outside the preview. Guest links receive only refresh signals for that share. Configure the proxy to allow short bursts of pointer updates. Guest comments have a separate 40-write per minute limit per source address as seen by Node, which may be shared behind a reverse proxy.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3840` | Host port for Compose |
| `PUBLIC_URL` | `http://localhost:<PORT>` | Browser and agent origin |
| `MAX_UPLOAD_MB` | `100` | Maximum upload in MiB |
| `S3_BUCKET` | unset | Enables object storage on a private bucket |
| `S3_ENDPOINT` | unset | Custom S3-compatible endpoint, using path-style URLs |
| `AWS_REGION` | `us-east-1` | Object store region |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | unset | Optional deployment credentials for object storage |

Set the storage backend before the first upload. The app needs object read, write and delete access in the selected bucket. Object names are UUIDs. Changing backends requires copying the objects under their original names. Files are temporarily spooled to disk during upload. Budget for concurrent uploads and for the complete version history.

## Preview behavior

- Export a single HTML file with inline JS, CSS and embedded assets. For a React prototype, bundle the app into one HTML file first. Interactive previews run inside a sandboxed iframe with scripts enabled and an opaque origin. The preview policy blocks remote scripts, fetches, form submissions and external images. Treat downloaded originals as files from the uploader.
- HTML pins follow a DOM path when possible and fall back to viewport coordinates. Changes to the document structure or interactive state can move a pin. Image pins are relative to the displayed image.
- Audio and video support depends on browser codecs. The browser loads a complete file before playback. PDF rendering happens locally in the browser.
- Text-based previews are limited to 5 MiB. The source viewer shows the first 10,000 lines and the table viewer shows up to 1,000 rows and 100 columns. Download the original to see the rest.

## Persistence and upgrades

The `database` volume contains accounts, artifact metadata, version records and comments. The `files` volume holds uploaded bytes with local storage. Both must be restored to the same point in time.

For a consistent backup, pause writes by stopping the app, export PostgreSQL and copy the files. Replace the file copy with a bucket snapshot when using object storage.

```sh
docker compose stop app
docker compose exec -T db pg_dump -U artifacts -Fc artifacts > artifacts.dump
docker compose cp app:/app/data ./artifacts-files
docker compose start app
```

Store both backups outside the checkout and protect them like the originals. Test a restore in a separate installation. Use `pg_restore` with the matching PostgreSQL version, restore the files under `/app/data` with ownership for the container's `node` user, and start the app.

### Moving from v0.2 to v0.3

Back up the database and files together before upgrading. Stop all v0.2 app processes before starting v0.3. On first start the app adds memory, editor grants, token activity and publisher attribution in PostgreSQL. Existing revisions are credited to the owner, the only person who could publish them in v0.2. Old agent labels were never stored for file uploads and stay blank. Existing links, credentials, discussions and file bytes are preserved. There are no default editors. Memory begins empty for existing artifacts. Rebuild any local stdio bridge to discover the new tools.

Verify an existing member can open a file and read its history. Check an old guest link and confirm guests cannot see Memory. Try a revision on a test artifact. A v0.2 server cannot write the new publisher field or enforce named grants. To roll back, stop the app and restore the matching pre-upgrade database and file backup with the previous image. Preserve a separate copy of any newer data first.

Upgrading from v0.1 preserves existing versions, authors and comments. Startup adds the review fields and keeps old links view-only. Older resolved threads have no recorded resolution version.

For upgrades, back up first, check out the desired version and run `docker compose up --build -d`. Inspect `docker compose ps` and `/health`, then open and download an existing file. Use `docker compose down` to stop the stack while retaining data. Adding the volumes flag removes the stored workspace.

## Local development

The server accepts `DATABASE_URL` or standard PostgreSQL client settings outside Compose. Use a dedicated empty development database. The app creates its tables at startup. `DATA_DIR` defaults to `./data`. Run `npm run build` and `npm start` with those settings. Rebuild after editing the frontend or server. The app serves built assets from `dist/`.
