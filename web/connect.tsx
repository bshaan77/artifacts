import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw } from "lucide-react";
import { api, isLocalUrl, post } from "./api.js";
import { CopyField, useAction } from "./common.js";
import "./connect.css";

type Token = { id: string; label: string; expires: string; last_used: string | null };
type Issued = { id: string; token: string };

const endpoint = location.origin + "/mcp";
const local = isLocalUrl(location.origin);
const prompt =
  'Call search_artifacts with query "growth". Report only the number of results on the first page. Make no changes.';

function httpJson(cursor = false) {
  const variable = cursor ? "${env:ARTIFACTS_AUTH}" : "${ARTIFACTS_TOKEN}";
  return `{
  "mcpServers": {
    "artifacts": {
      ${cursor ? "" : '"type": "http", '}"url": "${endpoint}",
      "headers": { "Authorization": "Bearer ${variable}" }
    }
  }
}`;
}

// Templates contain variable references only. The one-time secret never enters setup or prompt text.
const recipes = {
  "Claude Code": {
    title: "Merge into your project’s .mcp.json",
    setup: httpJson(),
  },
  Codex: {
    title: "Run in your terminal",
    setup: `codex mcp add artifacts --url "${endpoint}" --bearer-token-env-var ARTIFACTS_TOKEN`,
  },
  Cursor: {
    title: "Merge into ~/.cursor/mcp.json",
    setup: httpJson(true),
  },
  Pi: {
    title: "Merge into ~/.pi/agent/mcp.json",
    setup: httpJson(),
  },
  "Mistral Vibe": {
    title: "Add to ~/.vibe/config.toml",
    setup: `[[mcp_servers]]
name = "artifacts"
transport = "streamable-http"
url = "${endpoint}"
[mcp_servers.auth]
type = "static"
api_key_env = "ARTIFACTS_TOKEN"`,
  },
  "Grok Build": {
    title: "Terminal UI · Add to ~/.grok/config.toml",
    setup: `[mcp_servers.artifacts]
url = "${endpoint}"
headers = { Authorization = "Bearer \${ARTIFACTS_TOKEN}" }`,
  },
  "Other MCP client": {
    title: "Streamable HTTP settings",
    setup: `URL: ${endpoint}
Authorization: Bearer <token>`,
  },
  "Local files (stdio)": {
    title: "Local bridge for mcpServers clients",
    setup: `{
  "mcpServers": {
    "artifacts": {
      "command": "node",
      "args": ["/path/to/artifacts/build/server/stdio.js"],
      "env": {
        "ARTIFACTS_URL": "${location.origin}",
        "ARTIFACTS_DIR": "/path/to/files-for-review"
      }
    }
  }
}`,
  },
};
type Client = keyof typeof recipes;

function CopyButton({ value, name }: { value: string; name: string }) {
  const [state, setState] = useState("");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("Copied");
        } catch {
          setState("Copy manually");
        }
        setTimeout(() => setState(""), 2000);
      }}
    >
      {state === "Copied" ? <Check /> : <Copy />}
      {state || "Copy " + name}
    </button>
  );
}

export function Agents() {
  const [client, setClient] = useState<Client>("Claude Code");
  const [label, setLabel] = useState<string>();
  const [tokens, setTokens] = useState<Token[]>();
  const [issued, setIssued] = useState<Issued>();
  const [checked, setChecked] = useState("");
  const { busy, run, error } = useAction();
  const recipe = recipes[client];
  const variable = client === "Cursor" ? "ARTIFACTS_AUTH" : "ARTIFACTS_TOKEN";

  async function reload() {
    setChecked("");
    const list = await api<Token[]>("/auth/tokens");
    setTokens(list);
    setIssued((current) => (list.some((token) => token.id === current?.id) ? current : undefined));
  }
  useEffect(() => {
    run(reload);
  }, []);

  return (
    <div className="connect">
      <p>
        Agents inherit your access to files and memory. Their names appear alongside yours on revisions and
        comments. Use a separate token for each agent.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (issued) return;
          run(async () => {
            setIssued(await post<Issued>("/auth/tokens", { label: label ?? client }));
            await reload();
          });
        }}
      >
        <label>
          Client
          <select aria-label="Client" value={client} onChange={(e) => setClient(e.target.value as Client)}>
            {Object.keys(recipes).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Agent name
          <input
            name="label"
            required
            value={label ?? client}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={64}
          />
        </label>
        <button className="primary" disabled={busy || !!issued}>
          <KeyRound />
          Create token
        </button>
      </form>
      {issued && (
        <div className="notice">
          <div className="row spread">
            <b>Copy your token now. It will only appear once.</b>
            <button type="button" onClick={() => setIssued(undefined)}>
              Hide
            </button>
          </div>
          <CopyField value={issued.token} />
        </div>
      )}
      {error}
      <section>
        {client === "Other MCP client" ? (
          <p>
            Supply the token through your client’s secret store. For stdio-only clients, choose Local files.
          </p>
        ) : (
          <p>
            Set <code>{variable}</code> in the {client === "Local files (stdio)" ? "bridge" : "client"}{" "}
            environment before launch. Keep tokens out of prompts and config files.
          </p>
        )}
        <div className="row spread">
          <b>{recipe.title}</b>
          <CopyButton key={client} name="setup" value={recipe.setup} />
        </div>
        <pre>{recipe.setup}</pre>
        {client === "Pi" && (
          <small>
            No built-in MCP? Review and install the third-party pi-mcp-adapter, then use the same JSON in
            ~/.config/mcp/mcp.json. See the setup guide below.
          </small>
        )}
        {client === "Local files (stdio)" && (
          <small>
            Build the bridge first. Replace both paths and use a dedicated folder with only files you intend
            to publish. See the setup guide below.
          </small>
        )}
        {!local && location.protocol !== "https:" && (
          <p role="alert">Open your workspace over HTTPS before sending an access token.</p>
        )}
        {local && (
          <small>This URL only works on this computer. Remote agents need a reachable HTTPS URL.</small>
        )}
      </section>
      <section>
        <div className="row spread">
          <b>First prompt</b>
          <CopyButton name="prompt" value={prompt} />
        </div>
        <p>{prompt}</p>
      </section>
      <section>
        <div className="row spread">
          <b>Token activity</b>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await reload();
                setChecked(new Date().toLocaleTimeString());
              })
            }
          >
            <RefreshCw />
            Check activity
          </button>
        </div>
        <small>
          Successful API calls update this time at most once a minute. They cannot verify the client.
        </small>
        <div role="status">
          {checked && <small>Checked at {checked}.</small>}
          {tokens?.length === 0 && <small>No active tokens.</small>}
          {tokens?.map((key) => (
            <div key={key.id} className="row spread record">
              <div className="grow">
                <b>{key.label}</b>
                <small>
                  {key.last_used ? "Last used " + new Date(key.last_used).toLocaleString() : "Never used"}
                  {" · "}Expires {new Date(key.expires).toLocaleDateString()}
                </small>
              </div>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api("/auth/tokens/" + key.id, "DELETE");
                    if (issued?.id === key.id) setIssued(undefined);
                    await reload();
                  })
                }
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      </section>
      <a
        href="https://github.com/bshaan77/artifacts/blob/main/docs/clients.md"
        target="_blank"
        rel="noreferrer"
      >
        Setup guide and local file uploads ↗
      </a>
    </div>
  );
}
