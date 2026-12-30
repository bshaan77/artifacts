import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  CircleCheck,
  Globe2,
  LockKeyhole,
  MessageCircle,
  RotateCcw,
  Share,
  UploadCloud,
  X,
  Bot,
  MessageCirclePlus,
  History,
  SlidersHorizontal,
  Link2,
  Columns2,
  Globe,
  NotebookText,
} from "lucide-react";
import {
  ago,
  api,
  isLocalUrl,
  post,
  type Anchor,
  type Feedback,
  intents,
  priorities,
  type Artifact,
  type Revision,
  type Thread,
  type User,
  anchorName,
  type Message,
  RequestError,
} from "./api.js";
import { Avatar, Brand, CopyField, FileIcon, Modal, useAction } from "./common.js";
import { Account, Upload } from "./account.js";
import { useLive } from "./live.js";
import { createRoom, LiveControls } from "./presence.js";
import { Compare } from "./compare.js";
import { Preview } from "./preview.js";
import { Editors } from "./editors.js";
import { Memory } from "./memory.js";
import "./handoff.css";

function Sharing({
  item,
  revision,
  close,
  refresh,
}: {
  item: Artifact;
  revision: Revision;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const path = "/artifacts/" + item.id;
  const share = path + "/versions/" + revision.version + "/share";
  const [link, setLink] = useState("");
  const [allowComments, setAllowComments] = useState(false);
  const { busy, run, error } = useAction();
  const active = revision.shared_until && Date.parse(revision.shared_until) > Date.now();
  return (
    <Modal title="Share artifact" close={close}>
      <label>
        Workspace access
        <select
          aria-label="Workspace access"
          aria-describedby="access-hint"
          value={item.visibility}
          disabled={busy}
          onChange={(e) => {
            const visibility = e.currentTarget.value;
            if (
              visibility === "workspace" &&
              !confirm(
                "Let every workspace member read all versions, memory history and comments on this artifact?",
              )
            )
              return;
            run(async () => {
              await api(path, "PATCH", { visibility });
              await refresh();
            });
          }}
        >
          <option value="private">Private · You and editors</option>
          <option value="workspace">Workspace · View and comment</option>
        </select>
        <small id="access-hint">
          Members with access can read every file version and memory revision. Changing visibility keeps named
          editors and guest links.
        </small>
      </label>
      <Editors item={item} refresh={refresh} />
      <label>
        Latest version for members with access
        <CopyField value={item.url} />
        {isLocalUrl(item.url) && (
          <small>
            Local links only work on this computer. To share either link across devices, use a workspace
            address others can reach.
          </small>
        )}
      </label>
      <section className="external">
        <h3>External link to v{revision.version}</h3>
        <p>Anyone with the link can view and download this version for 7 days. Guests can’t access memory.</p>
        {!link && (
          <label>
            New link access
            <select
              value={allowComments ? "review" : "read"}
              onChange={(e) => setAllowComments(e.target.value === "review")}
            >
              <option value="read">View only</option>
              <option value="review">View and comment</option>
            </select>
          </label>
        )}
        {allowComments && (
          <p>Guests can start threads and read replies on this link. Workspace discussions stay private.</p>
        )}
        {active && (
          <small>
            {revision.allow_comments ? "Review" : "View-only"} link expires{" "}
            {new Date(revision.shared_until!).toLocaleString()}. Replacing this link immediately disables the
            old one.
          </small>
        )}
        {link && (
          <>
            <CopyField value={link} />
            <a href={link} target="_blank" rel="noreferrer">
              Preview as guest ↗
            </a>
          </>
        )}
        <div className="row">
          {!link && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setLink((await post<{ url: string }>(share, { allow_comments: allowComments })).url);
                  await refresh();
                })
              }
            >
              <Link2 />
              {active ? "Replace existing link" : allowComments ? "Create review link" : "Create public link"}
            </button>
          )}
          {active && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(share, "DELETE");
                  setLink("");
                  await refresh();
                })
              }
            >
              Revoke link
            </button>
          )}
        </div>
      </section>
      {error}
    </Modal>
  );
}

function HistoryPanel({
  item,
  owner,
  select,
  close,
  current,
}: {
  item: Artifact;
  owner: boolean;
  select: (revision: number) => void;
  close: () => void;
  current: number;
}) {
  const { busy, error, run } = useAction();
  return (
    <Modal title="Version history" close={close}>
      {item.versions.map((rev) => (
        <div className="row record" key={rev.version}>
          <button
            className="history-entry grow"
            onClick={() => {
              select(rev.version);
              close();
            }}
          >
            <b>
              Version {rev.version} {rev.version === item.version ? "· Latest" : ""}{" "}
              {current === rev.version && <Check />}
            </b>
            <small>
              {rev.filename} · {new Date(rev.created).toLocaleString()}
            </small>
            <span>
              Published by {rev.publisher}
              {rev.agent && <small>Agent label · {rev.agent}</small>}
            </span>
            {rev.note && <p>{rev.note}</p>}
          </button>
          {owner && rev.version !== item.version && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (
                    !confirm(
                      "Publish a copy of v" + rev.version + " as a new version? Memory stays unchanged.",
                    )
                  )
                    return;
                  await post("/artifacts/" + item.id + "/versions/" + rev.version + "/restore", {
                    baseVersion: item.version,
                  });
                  location.assign("/a/" + item.id);
                })
              }
            >
              <RotateCcw />
              Restore
            </button>
          )}
        </div>
      ))}
      {error}
    </Modal>
  );
}

function Comment({ message, children }: { message: Message; children?: React.ReactNode }) {
  return (
    <div className="message">
      <div className="row">
        {message.agent ? (
          <span className="avatar bot">
            <Bot />
          </span>
        ) : (
          <Avatar name={message.name} />
        )}
        <b>{message.agent || message.name}</b>
        {message.guest && <span className="guest-tag">Guest</span>}
        <small title={new Date(message.created).toLocaleString()}>{ago(message.created)}</small>
        <span className="grow" />
        {children}
      </div>
      {message.agent && <small>Agent for {message.name}</small>}
      <p>{message.body}</p>
    </div>
  );
}

function Composer({
  draft,
  version,
  cancel,
  send,
  reply = false,
  guest,
  name,
  setName,
  external,
  onDraft,
}: {
  draft?: Anchor | null;
  version: number;
  cancel: () => void;
  send: (body: string, feedback: Partial<Feedback>) => Promise<void>;
  reply?: boolean;
  guest: boolean;
  name: string;
  setName: (value: string) => void;
  external?: boolean;
  onDraft?: (dirty: boolean) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  const [intent, setIntent] = useState<Feedback["intent"]>("comment");
  const [priority, setPriority] = useState<Feedback["priority"]>("normal");
  const { busy, run, error } = useAction();
  useEffect(() => {
    if (draft || reply) ref.current?.focus();
  }, [draft]);
  const context =
    (draft && ("quote" in draft ? draft.quote : undefined)) ||
    (draft && "label" in draft ? draft.label : undefined);
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value.trim() || (guest && !name.trim())) return;
        run(async () => {
          await send(value, reply ? {} : { intent, priority });
          setValue("");
          setIntent("comment");
          setPriority("normal");
          onDraft?.(false);
        });
      }}
    >
      {guest && (
        <input
          aria-label="Your name"
          placeholder="Your name"
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      )}
      {draft && (
        <div className="row spread">
          <b>
            {anchorName(draft)} · v{version}
          </b>
          {context && <span className="quote-inline">{context}</span>}
          <button type="button" className="icon" title="Remove anchor" onClick={cancel}>
            <X />
          </button>
        </div>
      )}
      <textarea
        ref={ref}
        placeholder={reply ? "Write a reply…" : "Add a comment…"}
        value={value}
        disabled={busy}
        maxLength={10000}
        onChange={(e) => {
          setValue(e.target.value);
          onDraft?.(!!e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
          if (e.key === "Escape" && (!reply || !value.trim() || confirm("Discard this reply?"))) cancel();
        }}
      />
      {external && (
        <small className="row public-note">
          <Globe />
          Visible to everyone with this review link
        </small>
      )}
      <div className="row spread">
        {reply ? (
          <button type="button" className="flat" onClick={cancel}>
            Cancel
          </button>
        ) : (
          <div className="row feedback-options">
            <select
              value={intent}
              aria-label="Feedback type"
              onChange={(e) => setIntent(e.target.value as Feedback["intent"])}
            >
              {Object.entries(intents).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              value={priority}
              aria-label="Priority"
              onChange={(e) => setPriority(e.target.value as Feedback["priority"])}
            >
              {Object.entries(priorities).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <small>v{version}</small>
          </div>
        )}
        <button
          className="primary"
          title={reply ? "Send reply" : "Send comment"}
          disabled={busy || !value.trim() || (guest && !name.trim())}
        >
          <ArrowUp />
        </button>
      </div>
      {error}
    </form>
  );
}

function ThreadInfo({ thread }: { thread: Thread }) {
  const a = thread.anchor;
  const quote = a && "quote" in a ? a.quote : null;
  const label = a && "x" in a ? a.label : null;
  return (
    <>
      {(thread.guest_thread || thread.intent !== "comment" || thread.priority !== "normal") && (
        <div className="row thread-labels">
          {thread.guest_thread && <span className="guest-tag">Guest thread</span>}
          {thread.intent !== "comment" && <span>{intents[thread.intent]}</span>}
          {thread.priority !== "normal" && (
            <span className={thread.priority}>{priorities[thread.priority]}</span>
          )}
        </div>
      )}
      {(quote || label) && <blockquote>{quote ? "“" + quote + "”" : label}</blockquote>}
      {thread.resolved_version && <small>Resolved in v{thread.resolved_version}</small>}
    </>
  );
}

type Snapshot = Revision & { title: string; expires: string };

export function Review({ path, user }: { path: string; user?: User }) {
  const [item, setItem] = useState<Artifact>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  // Zero follows new revisions. Lock the visible version while the reviewer is writing.
  const [number, setNumber] = useState(Number(new URLSearchParams(location.search).get("v")) || 0);
  const [held, setHeld] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [filter, setFilter] = useState("open");
  const [selected, setSelected] = useState("");
  const [reply, setReply] = useState("");
  const [draft, setDraft] = useState<Anchor | null>(null);
  const [modal, setModal] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [live, setLive] = useState(() => localStorage.getItem("artifacts.live") !== "off");
  const [mobile, setMobile] = useState(false);
  const [failure, setFailure] = useState("");
  const [name, setName] = useState("");
  const { run, error } = useAction();
  const sequence = useRef(0);
  const guest = !user;
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      if (guest) {
        const next = await api<Snapshot>(path);
        const comments = next.allow_comments ? await api<Thread[]>(path + "/threads") : [];
        if (current !== sequence.current) return;
        setSnapshot(next);
        setThreads(comments);
        document.title = next.title + " · Artifacts";
      } else {
        const [next, comments] = await Promise.all([api<Artifact>(path), api<Thread[]>(path + "/threads")]);
        if (current !== sequence.current) return;
        setItem(next);
        setThreads(comments);
        document.title = next.title + " · Artifacts";
      }
      setFailure("");
    } catch (e) {
      if (current !== sequence.current) return;
      if (e instanceof RequestError && e.status === 401 && !guest) return location.reload();
      if (e instanceof RequestError && [403, 404].includes(e.status)) {
        setItem(undefined);
        setSnapshot(undefined);
        setThreads([]);
        setModal("");
        document.title = "Artifacts";
        setFailure(guest ? "This link is unavailable or has expired." : e.message);
      } else setFailure("Connection interrupted. Retrying…");
    }
  }, [path, guest]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!snapshot) return;
    const timer = window.setTimeout(refresh, Math.max(1000, Date.parse(snapshot.expires) - Date.now() + 100));
    return () => window.clearTimeout(timer);
  }, [snapshot?.expires, refresh]);
  const latest = item?.versions[0];
  const revision = snapshot ?? item?.versions.find((v) => v.version === (number || held)) ?? latest;
  const connected = !!user && !!revision && live;
  const room = useMemo(() => (connected ? createRoom(path) : undefined), [path, connected]);
  useEffect(() => {
    if (revision) room?.view(revision.version);
  }, [room, revision?.version]);
  useEffect(() => room?.join(), [room]);
  useLive(path, refresh, room?.receive);
  if (!revision)
    return (
      <div className="empty">
        <Brand />
        <p>{failure || "Opening artifact…"}</p>
      </div>
    );
  const n = revision.version;
  const owner = item && user && item.author === user.id;
  const editable = !guest || !!snapshot?.allow_comments;
  const visible = threads.filter(
    (t) => reply === t.id || filter === "all" || t.resolved === (filter === "resolved"),
  );
  const focused = visible.find((t) => t.id === selected);
  const filePath = snapshot ? path : path + "/versions/" + n;
  const identity = { guest, name, setName };
  function close() {
    setModal("");
    if (!draft && !dirty && !reply) setHeld(0);
  }
  function open(panel: string) {
    setHeld(n);
    setModal(panel);
  }
  function select(version: number) {
    if (version !== n && (draft || dirty || reply) && !confirm("Discard this draft and switch versions?"))
      return false;
    if (version === n) {
      if (version === item?.version) setNumber(0);
      return true;
    }
    const follow = version === item?.version;
    setNumber(follow ? 0 : version);
    setHeld(0);
    setDirty(false);
    history.replaceState(null, "", location.pathname + (follow ? "" : "?v=" + version));
    setSelected("");
    setDraft(null);
    setReply("");
    return true;
  }
  function choose(t: Thread, fromCanvas = false) {
    if (t.version !== n && !select(t.version)) return;
    setSelected(t.id);
    if (fromCanvas) {
      setCollapsed(false);
      setMobile(window.matchMedia("(max-width: 760px)").matches);
      requestAnimationFrame(() =>
        document.getElementById(t.id)?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
      );
    }
  }
  function endReply() {
    setReply("");
    if (!dirty && !draft) setHeld(0);
  }
  async function respond(thread: Thread, data: object) {
    await post(path + "/threads/" + thread.id, guest ? { ...data, name } : data);
    if (reply === thread.id) endReply();
    await refresh();
  }
  return (
    <div className="review">
      <header>
        {snapshot ? (
          <>
            <Brand />
            <div className="separator" />
            <strong className="snapshot-title grow">{snapshot.title}</strong>
            <small>
              v{n} · {editable ? "Guest review" : "View only"}
            </small>
          </>
        ) : (
          item &&
          user && (
            <>
              <a href="/" title="Back to library" className="back">
                <ArrowLeft />
              </a>
              <div className="separator" />
              <div className="row title grow">
                <span className="file-badge">
                  <FileIcon name={revision.filename} />
                </span>
                <strong>{item.title}</strong>
                <button className="version" title="Version history" onClick={() => open("history")}>
                  v{n}
                  <ChevronDown />
                </button>
              </div>
              <LiveControls
                room={room}
                toggle={() => {
                  localStorage.setItem("artifacts.live", live ? "off" : "on");
                  setLive(!live);
                }}
              />
              <div className="row muted wide">
                {item.visibility === "private" ? (
                  <>
                    <LockKeyhole />
                    Private
                  </>
                ) : (
                  <>
                    <Globe2 />
                    Workspace
                  </>
                )}
              </div>
              <button title="Memory" onClick={() => open("memory")}>
                <NotebookText />
                <span className="memory-label">Memory</span>
              </button>
              {item.versions.length > 1 && (
                <button title="Compare versions" onClick={() => open("compare")}>
                  <Columns2 />
                  <span className="wide">Compare</span>
                </button>
              )}
              {item.can_edit && (
                <button
                  title={n === item.version ? "Upload new version" : "Go to the latest version to publish"}
                  disabled={n !== item.version}
                  onClick={() => open("upload")}
                >
                  <UploadCloud />
                  <span className="wide">New version</span>
                </button>
              )}
              {owner && (
                <button title="Share" className="primary" onClick={() => open("share")}>
                  <Share />
                  <span className="wide">Share</span>
                </button>
              )}
              <Account user={user} />
            </>
          )
        )}
        {editable && (
          <button
            title="Toggle comments"
            aria-pressed={!collapsed}
            className={"comments-toggle row " + (!collapsed ? "chosen" : "")}
            onClick={() => setCollapsed(!collapsed)}
          >
            <MessageCircle />
            {visible.length}
          </button>
        )}
        {editable && (
          <button className="narrow" title="Comments" onClick={() => setMobile(!mobile)}>
            <MessageCircle />
            {visible.length}
          </button>
        )}
      </header>
      {item && n !== item.version && (
        <div className="banner" role="status">
          <History />
          Viewing v{n}
          <button className="flat" onClick={() => select(item.version)}>
            Go to latest (v{item.version})
          </button>
        </div>
      )}
      {failure && <p role="alert">{failure}</p>}
      <div className="workspace">
        <Preview
          key={n}
          room={room}
          path={filePath}
          revision={revision}
          discussion={
            editable
              ? {
                  threads: visible,
                  focused,
                  draft,
                  choose: (t) => choose(t, true),
                  place: (anchor) => {
                    setHeld(n);
                    setSelected("");
                    setDraft(anchor);
                    setCollapsed(false);
                    setMobile(window.matchMedia("(max-width: 760px)").matches);
                  },
                }
              : undefined
          }
        />
        {editable && (
          <aside className={(mobile ? "shown " : "") + (collapsed ? "collapsed" : "")}>
            <div className="discussion-top row">
              <h2>Comments</h2>
              <span className="counter">{visible.length}</span>
              <span className="grow" />
              <label className="filter row">
                <SlidersHorizontal />
                <select
                  aria-label="Filter comments"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="open">Open</option>
                  <option value="resolved">Resolved</option>
                  <option value="all">All</option>
                </select>
              </label>
              <button className="narrow" title="Close comments" onClick={() => setMobile(false)}>
                <X />
              </button>
            </div>
            {error}
            <div className="threads scroll">
              {visible.length === 0 && (
                <div className="empty">
                  <MessageCirclePlus size={30} />
                  <h3>{filter === "resolved" ? "No resolved threads" : "No open comments"}</h3>
                  {filter !== "resolved" && <p>Start a conversation about this version.</p>}
                </div>
              )}
              {visible.map((t, i) => (
                <section key={t.id} id={t.id} className={"thread " + (selected === t.id ? "selected" : "")}>
                  <ThreadInfo thread={t} />
                  <Comment message={t.messages[0]}>
                    {!guest && (
                      <button
                        className={"icon resolve " + (t.resolved ? "done" : "")}
                        title={t.resolved ? "Reopen" : "Resolve"}
                        onClick={() => run(() => respond(t, { resolved: !t.resolved }))}
                      >
                        <CircleCheck />
                      </button>
                    )}
                  </Comment>
                  {t.messages.length > 1 && (
                    <div className="replies">
                      {t.messages.slice(1).map((m) => (
                        <Comment key={m.id} message={m} />
                      ))}
                    </div>
                  )}
                  <div className="row thread-foot">
                    <button
                      className="flat"
                      onClick={() => {
                        choose(t);
                        setMobile(false);
                      }}
                      title="Show in preview"
                    >
                      {t.anchor && (
                        <span className="pin-label">
                          {anchorName(t.anchor) === "Pin" ? "#" + (i + 1) : anchorName(t.anchor)}
                        </span>
                      )}
                      v{t.version}
                    </button>
                    <button
                      className="flat"
                      onClick={() => {
                        setHeld(n);
                        setReply(t.id);
                      }}
                    >
                      Reply
                    </button>
                  </div>
                  {reply === t.id && (
                    <Composer
                      {...identity}
                      reply
                      external={t.guest_thread}
                      version={t.version}
                      cancel={endReply}
                      send={(body) => respond(t, { body })}
                    />
                  )}
                </section>
              ))}
            </div>
            <footer>
              <Composer
                key={n}
                {...identity}
                external={guest}
                draft={draft}
                version={n}
                onDraft={(value) => {
                  setDirty(value);
                  if (value) setHeld(n);
                  else if (!draft && !reply) setHeld(0);
                }}
                cancel={() => {
                  setDraft(null);
                  if (!dirty && !reply) setHeld(0);
                }}
                send={async (body, feedback) => {
                  const added = await post<{ id: string }>(path + "/threads", {
                    body,
                    anchor: draft,
                    version: n,
                    ...feedback,
                    ...(guest ? { name } : {}),
                  });
                  setDraft(null);
                  setDirty(false);
                  setFilter("open");
                  setSelected(added.id);
                  if (!reply) setHeld(0);
                  await refresh();
                  requestAnimationFrame(() =>
                    document.getElementById(added.id)?.scrollIntoView({ block: "nearest" }),
                  );
                }}
              />
            </footer>
          </aside>
        )}
      </div>
      {item && <Memory item={item} current={n} open={modal === "memory"} close={close} />}
      {modal === "upload" && item && user && <Upload item={item} user={user} close={close} />}
      {modal === "history" && item && (
        <HistoryPanel item={item} owner={!!owner} current={n} select={select} close={close} />
      )}
      {modal === "share" && owner && (
        <Sharing item={item} revision={revision} refresh={refresh} close={close} />
      )}
      {modal === "compare" && item && (
        <Compare
          item={item}
          current={n}
          threads={threads}
          close={close}
          open={(version) => {
            select(version);
            close();
          }}
        />
      )}
    </div>
  );
}
