import { useEffect, useState } from "react";
import { ArrowRight, KeyRound, Plus, Users, LogOut, Unplug, LockKeyhole, Globe2, FileUp } from "lucide-react";
import { type User, type Item, api, post, size, fragment } from "./api.js";
import { Avatar, Brand, CopyField, Modal, useAction } from "./common.js";

export function Login({ setup }: { setup: boolean }) {
  const invite = fragment.get("invite");
  const register = setup || !!invite;
  const { busy, error, run } = useAction();
  return (
    <main className="auth-page">
      <section className="login">
        <Brand />
        <h1>{setup ? "Create your workspace" : invite ? "Join your team" : "Welcome back"}</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const fields = Object.fromEntries(new FormData(event.currentTarget));
            run(async () => {
              await post(register ? "/auth/register" : "/auth/login", fields);
              history.replaceState(null, "", location.pathname + location.search);
              location.reload();
            });
          }}
        >
          {register && (
            <label>
              Full name
              <input required name="name" maxLength={64} autoComplete="name" />
            </label>
          )}
          <label>
            Email address
            <input required name="email" type="email" autoComplete="username" />
          </label>
          <label>
            Password
            <input
              required
              name="password"
              type="password"
              minLength={10}
              maxLength={256}
              placeholder={register ? "At least 10 characters" : ""}
              autoComplete={register ? "new-password" : "current-password"}
            />
          </label>
          {setup && (
            <label>
              Setup code
              <input required name="code" />
              <small>
                Find this in the server logs with <code>docker compose logs app</code>.
              </small>
            </label>
          )}
          {invite && !setup && <input type="hidden" name="code" value={invite} />}
          {error}
          <button className="primary" disabled={busy}>
            {setup ? "Create workspace" : invite ? "Join workspace" : "Sign in"} <ArrowRight />
          </button>
          {invite && <a href="/">Already a member? Sign in</a>}
        </form>
      </section>
    </main>
  );
}

type Access = { id: string; label: string; expires: string };
type Team = { members: (User & { active: boolean })[]; invites: Access[] };

function Agents() {
  const [tokens, setTokens] = useState<Access[]>([]);
  const [token, setToken] = useState("");
  const { busy, run, error } = useAction();
  async function reload() {
    setTokens(await api("/auth/tokens"));
  }
  useEffect(() => {
    run(reload);
  }, []);
  return (
    <>
      <label>
        Streamable HTTP endpoint
        <CopyField value={location.origin + "/mcp"} />
      </label>
      <p>
        Connect your MCP client with a bearer token. Each agent can read your workspace, comment as you and
        publish revisions to your artifacts.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          run(async () => {
            const { token } = await post<{ token: string }>("/auth/tokens", { label: fields.get("label") });
            setToken(token);
            await reload();
          });
        }}
      >
        <label>
          Agent name
          <input name="label" required placeholder="Design assistant" maxLength={64} />
        </label>
        <button className="primary" disabled={busy}>
          <KeyRound />
          Create token
        </button>
      </form>
      {token && (
        <label className="notice">
          Copy your token now. It will only appear once.
          <CopyField value={token} />
        </label>
      )}
      {error}
      {tokens.map((key) => (
        <div key={key.id} className="row spread record">
          <div>
            <b>{key.label}</b>
            <small>Expires {new Date(key.expires).toLocaleDateString()}</small>
          </div>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api("/auth/tokens/" + key.id, "DELETE");
                setToken("");
                await reload();
              })
            }
          >
            Revoke
          </button>
        </div>
      ))}
      <a href="https://github.com/bshaan77/artifacts#connect-an-agent" target="_blank" rel="noreferrer">
        Setup guide and local file uploads ↗
      </a>
    </>
  );
}

function Members() {
  const [team, setTeam] = useState<Team>();
  const [link, setLink] = useState("");
  const { busy, run, error } = useAction();
  async function reload() {
    setTeam(await api("/auth/team"));
  }
  useEffect(() => {
    run(reload);
  }, []);
  return (
    <>
      <p>Each invitation lets one person join the workspace within 48 hours.</p>
      <button
        className="primary"
        disabled={busy}
        onClick={() =>
          run(async () => {
            setLink((await post<{ url: string }>("/auth/invites")).url);
            await reload();
          })
        }
      >
        <Plus />
        Create invite link
      </button>
      {link && <CopyField value={link} />}
      {error}
      {team?.invites.map((invite) => (
        <div className="row spread record" key={invite.id}>
          <small>Invitation expires {new Date(invite.expires).toLocaleString()}</small>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api("/auth/invites/" + invite.id, "DELETE");
                setLink("");
                await reload();
              })
            }
          >
            Revoke
          </button>
        </div>
      ))}
      {team?.members.map((member) => (
        <div className="row record" key={member.id}>
          <Avatar name={member.name} />
          <div className="grow">
            <b>{member.name}</b>
            <small>{member.email}</small>
          </div>
          {member.admin ? (
            <small>Admin</small>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("/auth/members/" + member.id, "PATCH", { active: !member.active });
                  await reload();
                })
              }
            >
              {member.active ? "Deactivate" : "Reactivate"}
            </button>
          )}
        </div>
      ))}
    </>
  );
}

export function Account({ user, connect = false }: { user: User; connect?: boolean }) {
  const [panel, setPanel] = useState("");
  const { error, run } = useAction();
  return (
    <>
      {connect && (
        <button className="flat" onClick={() => setPanel("Connect agent")}>
          <Unplug />
          <span>Connect agent</span>
        </button>
      )}
      <button title="Account" className="profile" onClick={() => setPanel("Account")}>
        <Avatar name={user.name} />
      </button>
      {panel && (
        <Modal title={panel} close={() => setPanel("")}>
          {panel === "Connect agent" ? (
            <Agents />
          ) : panel === "Members" ? (
            <Members />
          ) : (
            <>
              <div className="row">
                <Avatar name={user.name} />
                <div>
                  <b>{user.name}</b>
                  <small>{user.email}</small>
                </div>
              </div>
              <button onClick={() => setPanel("Connect agent")}>
                <Unplug />
                Connect agent
              </button>
              {user.admin && (
                <button onClick={() => setPanel("Members")}>
                  <Users />
                  Members
                </button>
              )}
              <button
                onClick={() =>
                  run(async () => {
                    await post("/auth/logout");
                    location.assign("/");
                  })
                }
              >
                <LogOut />
                Sign out
              </button>
              {error}
            </>
          )}
        </Modal>
      )}
    </>
  );
}

export function Upload({ item, close, user }: { item?: Item; close: () => void; user: User }) {
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState("private");
  const { error, run, busy } = useAction();
  function select(next?: File) {
    if (!next) return;
    setFile(next);
    if (!title || title === file?.name) setTitle(next.name.slice(0, 160));
  }
  return (
    <Modal title={item ? "Upload a new version" : "Upload an artifact"} close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!file) return;
          const data = new FormData(event.currentTarget);
          data.set("file", file);
          if (item) data.set("baseVersion", String(item.version));
          else data.set("visibility", visibility);
          run(async () => {
            const result = await post<Item>(
              item ? "/artifacts/" + item.id + "/versions" : "/artifacts",
              data,
            );
            location.assign("/a/" + result.id);
          });
        }}
      >
        <label
          className="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            select(e.dataTransfer.files[0]);
          }}
        >
          <FileUp size={28} />
          {file ? file.name : "Drop a file here or browse"}
          <small>{file ? size(file.size) : "Any file up to " + size(user.maxBytes)}</small>
          <input type="file" onChange={(e) => select(e.target.files?.[0])} />
        </label>
        {!item && (
          <label>
            Title
            <input
              name="title"
              required
              value={title}
              maxLength={160}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        {item ? (
          <label>
            Version notes
            <textarea name="note" maxLength={500} placeholder="What changed?" />
          </label>
        ) : (
          <div className="row">
            <button
              type="button"
              className={visibility === "private" ? "chosen" : ""}
              onClick={() => setVisibility("private")}
            >
              <LockKeyhole />
              Only me
            </button>
            <button
              type="button"
              className={visibility === "workspace" ? "chosen" : ""}
              onClick={() => setVisibility("workspace")}
            >
              <Globe2 />
              Workspace
            </button>
          </div>
        )}
        {file && file.size > user.maxBytes && <p role="alert">Choose a smaller file.</p>}
        {error}
        <button className="primary" disabled={!file || busy || file.size > user.maxBytes}>
          {busy ? "Uploading…" : item ? "Publish version " + (item.version + 1) : "Upload artifact"}
        </button>
      </form>
    </Modal>
  );
}
