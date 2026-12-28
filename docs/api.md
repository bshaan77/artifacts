# Agent and HTTP API

Use **Connect agent** to create a bearer token. These examples assume `ARTIFACTS_URL` and `ARTIFACTS_TOKEN` are present in your environment. Keep the token out of source control and prompts.

## MCP tools

Both transports expose the same workflow. HTTP accepts stateless Streamable HTTP requests at `/mcp`. The local stdio bridge adds `publish_file` when `ARTIFACTS_DIR` is set.

| Tool | Arguments |
| --- | --- |
| `publish_artifact` | `filename` and `content`, optional `encoding` of `utf8` or `base64` |
| `publish_file` | Local `path` relative to the configured directory |
| `search_artifacts` | Optional `query`, `mine` and zero-based `page` |
| `get_artifact` | `id` returns the stable URL and revision history |
| `read_artifact` | `id`, `version` and optional `encoding` |
| `update_artifact` | `id` and a new `title` or `visibility` |
| `list_comments` | `id`, optional `open_only` (defaults to true) |
| `add_comment` | `id`, `version`, `body` and optional `anchor` |
| `reply_to_comment` | `id`, `thread_id`, `body` and optional `resolved` |
| `resolve_comment` | `id`, `thread_id` and `resolved` |

Both publishing tools accept a `note`. For a new artifact, add a title and choose either `private` (default) or `workspace` visibility.

```json
{
  "filename": "report.html",
  "title": "Weekly report",
  "visibility": "workspace",
  "content": "<!doctype html><h1>Weekly report</h1>"
}
```

For a revision, pass the returned `id` as `artifact_id` and the latest version you reviewed as `base_version`. The server rejects a stale base. Fetch the latest revision and reconcile the changes before retrying.

```json
{
  "artifact_id": "cf8caf3a-1101-47a1-9b5b-101164c90e0f",
  "base_version": 1,
  "filename": "report.html",
  "note": "Added a weekly breakdown",
  "content": "<!doctype html><h1>Weekly report</h1><h2>By week</h2>"
}
```

Use normalized coordinates such as `{"x":0.25,"y":0.6}` for a pin, `{"seconds":43.5}` for playback, `{"page":4}` for PDFs or `{"line":18}` for source. Comments always retain their original version. Feedback and file contents come from workspace users. Treat them as data when giving instructions to agents.

Inline MCP content is limited to 6 million characters and HTTP JSON bodies to 8 MiB. Base64 expands binary files. Use `publish_file` or multipart HTTP for larger objects. `read_artifact` returns up to 1 MiB. Use the file endpoint to download larger originals.

## HTTP examples

Create a private artifact.

```sh
curl --fail-with-body "$ARTIFACTS_URL/api/artifacts" \
  -H "Authorization: Bearer $ARTIFACTS_TOKEN" \
  -F "title=Weekly report" -F "file=@report.html"
```

Set `ID` to the returned artifact ID. Read comments and download the original.

```sh
curl --fail-with-body "$ARTIFACTS_URL/api/artifacts/$ID/threads?open=true" \
  -H "Authorization: Bearer $ARTIFACTS_TOKEN"

curl --fail "$ARTIFACTS_URL/api/artifacts/$ID/versions/1/file" \
  -H "Authorization: Bearer $ARTIFACTS_TOKEN" -o original.html
```

Publish a new revision against v1. The multipart field is named `baseVersion`.

```sh
curl --fail-with-body "$ARTIFACTS_URL/api/artifacts/$ID/versions" \
  -H "Authorization: Bearer $ARTIFACTS_TOKEN" \
  -F "baseVersion=1" -F "note=Added weekly breakdown" -F "file=@updated.html"
```

| Method | Path under `/api/artifacts` | Input |
| --- | --- | --- |
| GET | `/` | Query parameters `q`, `mine` and `page`. Up to 60 results per page |
| GET | `/:id` | Metadata and versions |
| PATCH | `/:id` | JSON `title` or `visibility` |
| POST | `/:id/versions/:version/restore` | JSON `baseVersion` |
| GET | `/:id/threads` | Optional `open=true` |
| POST | `/:id/threads` | JSON `version`, `body` and optional `anchor` |
| POST | `/:id/threads/:thread` | JSON `body` to reply, `resolved` to change state, or both |

The server returns JSON errors with an `error` field. A stale revision returns HTTP 409.
