import { useCallback, useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import {
  ago,
  api,
  post,
  type Anchor,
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
import { Preview } from "./preview.js";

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
  const { busy, run, error } = useAction();
  const active = revision.shared_until && Date.parse(revision.shared_until) > Date.now();
  return (
    <Modal title="Share artifact" close={close}>
      <label>
        Workspace access
        <select
          value={item.visibility}
          disabled={busy}
          onChange={(e) => {
            const visibility = e.currentTarget.value;
            run(async () => {
              await api(path, "PATCH", { visibility });
              await refresh();
            });
          }}
        >
          <option value="private">Private · Only me</option>
          <option value="workspace">Workspace · Everyone can view and comment</option>
        </select>
      </label>
      <label>
        Latest version
        <CopyField value={item.url} />
      </label>
      <section className="external">
        <h3>External link to v{revision.version}</h3>
        <p>
          Anyone with this link can view and download this version for 7 days. Comments stay in your
          workspace.
        </p>
        {active && <small>Link expires {new Date(revision.shared_until!).toLocaleString()}</small>}
        {link && <CopyField value={link} />}
        <div className="row">
          {!link && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setLink((await post<{ url: string }>(share)).url);
                  await refresh();
                })
              }
            >
              <Link2 />
              {active ? "Replace existing link" : "Create public link"}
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
            {rev.note && <p>{rev.note}</p>}
          </button>
          {owner && rev.version !== item.version && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!confirm("Publish a copy of v" + rev.version + " as a new version?")) return;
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
}: {
  draft?: Anchor | null;
  version: number;
  cancel: () => void;
  send: (body: string) => Promise<void>;
  reply?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  const { busy, run, error } = useAction();
  useEffect(() => {
    if (draft || reply) ref.current?.focus();
  }, [draft]);
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value.trim()) return;
        run(async () => {
          await send(value);
          setValue("");
        });
      }}
    >
      {draft && (
        <div className="row spread">
          <b>
            {anchorName(draft)} · v{version}
          </b>
          <button type="button" className="icon" title="Remove anchor" onClick={cancel}>
            <X />
          </button>
        </div>
      )}
      <textarea
        ref={ref}
        placeholder={reply ? "Write a reply…" : "Add a comment…"}
        value={value}
        maxLength={10000}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
          if (e.key === "Escape") cancel();
        }}
      />
      <div className="row spread">
        {reply ? (
          <button type="button" className="flat" onClick={cancel}>
            Cancel
          </button>
        ) : (
          <small>Comment on v{version}</small>
        )}
        <button
          className="primary"
          title={reply ? "Send reply" : "Send comment"}
          disabled={busy || !value.trim()}
        >
          <ArrowUp />
        </button>
      </div>
      {error}
    </form>
  );
}

export function Review({ id, user }: { id: string; user: User }) {
  const path = "/artifacts/" + id;
  const [item, setItem] = useState<Artifact>();
  const [number, setNumber] = useState(Number(new URLSearchParams(location.search).get("v")) || 0);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [filter, setFilter] = useState("open");
  const [selected, setSelected] = useState("");
  const [reply, setReply] = useState("");
  const [draft, setDraft] = useState<Anchor | null>(null);
  const [modal, setModal] = useState("");
  const [mobile, setMobile] = useState(false);
  const [failure, setFailure] = useState("");
  const { run, error } = useAction();
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    const [next, comments] = await Promise.all([api<Artifact>(path), api<Thread[]>(path + "/threads")]);
    if (request !== sequence.current) return;
    document.title = next.title + " · Artifacts";
    setItem(next);
    setNumber((current) => (next.versions.some((v) => v.version === current) ? current : next.version));
    setThreads(comments);
    setFailure("");
  }, [path]);

  useEffect(() => {
    const poll = () =>
      refresh().catch((e) => {
        if (e instanceof RequestError) {
          if (e.status === 401) location.reload();
          if (e.status === 404) setItem(undefined);
        }
        setFailure(e.message);
      });
    poll();
    const timer = setInterval(() => {
      if (!document.hidden) poll();
    }, 12000);
    window.addEventListener("focus", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [refresh]);

  if (!item)
    return (
      <div className="empty">
        <Brand />
        <p>{failure || "Opening artifact…"}</p>
      </div>
    );
  const revision = item.versions.find((v) => v.version === number)!;
  const owner = item.author === user.id;
  const visible = threads.filter((t) => filter === "all" || t.resolved === (filter === "resolved"));
  const focused = visible.find((t) => t.id === selected);
  const close = () => setModal("");
  function select(version: number) {
    setNumber(version);
    history.replaceState(null, "", "/a/" + id + "?v=" + version);
    setDraft(null);
    setSelected("");
    setReply("");
  }
  function choose(t: Thread, fromCanvas = false) {
    if (t.version !== number) select(t.version);
    setSelected(t.id);
    if (fromCanvas) {
      setMobile(window.matchMedia("(max-width: 760px)").matches);
      requestAnimationFrame(() =>
        document.getElementById(t.id)?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
      );
    }
  }
  async function respond(thread: Thread, data: object) {
    await post(path + "/threads/" + thread.id, data);
    setReply("");
    await refresh();
  }
  return (
    <div className="review">
      <header>
        <a href="/" title="Back to library" className="back">
          <ArrowLeft />
        </a>
        <div className="separator" />
        <div className="row title grow">
          <span className="file-badge">
            <FileIcon name={revision.filename} />
          </span>
          <strong>{item.title}</strong>
          <button className="version" title="Version history" onClick={() => setModal("history")}>
            v{number}
            <ChevronDown />
          </button>
        </div>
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
        <button className="narrow" title="Comments" onClick={() => setMobile(!mobile)}>
          <MessageCircle />
          {visible.length}
        </button>
        {owner && (
          <>
            <button title="Upload new version" onClick={() => setModal("upload")}>
              <UploadCloud />
              <span className="wide">New version</span>
            </button>
            <button title="Share" className="primary" onClick={() => setModal("share")}>
              <Share />
              <span className="wide">Share</span>
            </button>
          </>
        )}
        <Account user={user} />
      </header>
      {number !== item.version && (
        <div className="banner">
          <History />
          Viewing v{number}
          <button className="flat" onClick={() => select(item.version)}>
            Go to latest (v{item.version})
          </button>
        </div>
      )}
      {failure && <p role="alert">{failure}</p>}
      <div className="workspace">
        <Preview
          key={number}
          path={path + "/versions/" + number}
          revision={revision}
          discussion={{
            threads: visible,
            focused,
            draft,
            choose: (t) => choose(t, true),
            place: (anchor) => {
              setSelected("");
              setDraft(anchor);
              setMobile(window.matchMedia("(max-width: 760px)").matches);
            },
          }}
        />
        <aside className={mobile ? "shown" : ""}>
          <div className="discussion-top row">
            <h2>Comments</h2>
            <span className="counter">{visible.length}</span>
            <span className="grow" />
            <label className="filter row">
              <SlidersHorizontal />
              <select aria-label="Filter comments" value={filter} onChange={(e) => setFilter(e.target.value)}>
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
                <Comment message={t.messages[0]}>
                  <button
                    className={"icon resolve " + (t.resolved ? "done" : "")}
                    title={t.resolved ? "Reopen" : "Resolve"}
                    onClick={() => run(() => respond(t, { resolved: !t.resolved }))}
                  >
                    <CircleCheck />
                  </button>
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
                  <button className="flat" onClick={() => setReply(t.id)}>
                    Reply
                  </button>
                </div>
                {reply === t.id && (
                  <Composer
                    reply
                    version={t.version}
                    cancel={() => setReply("")}
                    send={(body) => respond(t, { body })}
                  />
                )}
              </section>
            ))}
          </div>
          <footer>
            <Composer
              draft={draft}
              version={number}
              cancel={() => setDraft(null)}
              send={async (body) => {
                const added = await post<{ id: string }>(path + "/threads", {
                  body,
                  anchor: draft,
                  version: number,
                });
                setDraft(null);
                setFilter("open");
                setSelected(added.id);
                await refresh();
                requestAnimationFrame(() =>
                  document.getElementById(added.id)?.scrollIntoView({ block: "nearest" }),
                );
              }}
            />
          </footer>
        </aside>
      </div>
      {modal === "upload" && <Upload item={item} user={user} close={close} />}
      {modal === "history" && (
        <HistoryPanel item={item} owner={owner} current={number} select={select} close={close} />
      )}
      {modal === "share" && <Sharing item={item} revision={revision} refresh={refresh} close={close} />}
    </div>
  );
}

export function Snapshot({ path }: { path: string }) {
  const [item, setItem] = useState<Revision & { title: string }>();
  const [error, setError] = useState("");
  useEffect(() => {
    api<Revision & { title: string }>(path)
      .then(setItem)
      .catch(() => setError("This link is unavailable or has expired."));
  }, [path]);
  if (!item)
    return (
      <div className="empty">
        <Brand />
        <p>{error || "Opening snapshot…"}</p>
      </div>
    );
  return (
    <div className="review">
      <header>
        <Brand />
        <div className="separator" />
        <strong>{item.title}</strong>
        <small>v{item.version} · View only</small>
      </header>
      <Preview path={path} revision={item} />
    </div>
  );
}
