import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { ArrowRight, LockKeyhole, Users, MessageCircle, Search, Plus, Sparkles, Layers3 } from "lucide-react";
import { api, post, type User, type Item, RequestError, ago, kind, size } from "./api.js";
import { Account, Upload, Login } from "./account.js";
import { Avatar, Brand, FileIcon, useAction } from "./common.js";
import { useLive } from "./live.js";
import { Review } from "./review.js";
import "./style.css";

function Library({ user }: { user: User }) {
  const [items, setItems] = useState<Item[]>([]);
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [generation, setGeneration] = useState(0);
  useLive("/artifacts", () => setGeneration((n) => n + 1));
  const [loaded, setLoaded] = useState(false);
  const [upload, setUpload] = useState(false);
  const [loadError, setLoadError] = useState("");
  const { error, run, busy } = useAction();
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await api<{ items: Item[]; more: boolean }>(
          `/artifacts?q=${encodeURIComponent(query)}&mine=${mine}&page=${page}`,
        );
        if (active) {
          setItems(result.items);
          setMore(result.more);
          setLoadError("");
          setLoaded(true);
        }
      } catch (e) {
        if (active) setLoadError((e as Error).message);
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, mine, page, generation]);

  async function example() {
    const form = new FormData();
    const sample = await fetch("/example.html");
    if (!sample.ok) throw Error("Could not load the example dashboard.");
    form.set("file", await sample.blob(), "growth.html");
    form.set("title", "Growth dashboard");
    const result = await post<Item>("/artifacts", form);
    try {
      await api("/artifacts/" + result.id + "/memory", "PUT", {
        base_version: result.version,
        base_revision: 0,
        purpose: "Compare acquisition trends at the weekly growth review.",
        constraints: "Keep the dashboard usable offline. Use only the sample data in this file.",
        decisions: [
          {
            decision: "Show 30 days by default.",
            reason: "The team compares a full month of signups with the previous period.",
          },
        ],
        sources: "Example dashboard · growth.html, v1",
      });
    } catch {
      throw Error("The dashboard was created without sample memory. Open it from your library.");
    }
    location.assign("/a/" + result.id);
  }
  return (
    <>
      <header>
        <Brand />
        <div className="grow" />
        <Account user={user} connect />
      </header>
      <main className="library">
        <div className="row spread">
          <h1>Artifacts</h1>
          <button className="primary" onClick={() => setUpload(true)}>
            <Plus />
            Upload<span className="wide"> artifact</span>
          </button>
        </div>
        <div className="library-tools">
          <div className="tabs">
            <button
              className={!mine ? "active" : ""}
              onClick={() => {
                setMine(false);
                setPage(0);
              }}
            >
              All artifacts
            </button>
            <button
              className={mine ? "active" : ""}
              onClick={() => {
                setMine(true);
                setPage(0);
              }}
            >
              Created by me
            </button>
          </div>
          <label className="search">
            <Search />
            <input
              type="search"
              maxLength={160}
              placeholder="Search by title, file or creator"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </label>
        </div>
        {error}
        {loadError && <p role="alert">{loadError}</p>}
        {!loaded ? (
          <p>Loading…</p>
        ) : !items.length && !page ? (
          <section className="empty">
            <Layers3 size={40} />
            <h2>{query ? "No matching artifacts" : "Start your first review"}</h2>
            {!query && (
              <>
                <p>Upload a file or try a dashboard. Open Memory to see why it starts with 30 days.</p>
                <button onClick={() => run(example)} disabled={busy}>
                  <Sparkles />
                  Try an example <ArrowRight />
                </button>
              </>
            )}
          </section>
        ) : (
          <section className="items">
            {items.map((item) => (
              <a href={"/a/" + item.id} key={item.id} className="item">
                <div className={"type " + kind(item.filename)}>
                  <FileIcon name={item.filename} size={22} />
                </div>
                <div className="grow">
                  <strong>{item.title}</strong>
                  <small>
                    {kind(item.filename)} · {size(item.size)} · v{item.version}
                    {item.can_edit && user.id !== item.author && " · Editor"}
                  </small>
                </div>
                <span className="row muted wide">
                  <Avatar name={item.name} />
                  {item.name}
                </span>
                <span className="row muted wide">
                  {item.visibility === "private" ? <LockKeyhole /> : <Users />}
                  {item.visibility === "private" ? "Private" : "Workspace"}
                </span>
                <span title="Open comments" className="row muted">
                  <MessageCircle />
                  {item.open}
                </span>
                <small>{ago(item.updated)}</small>
              </a>
            ))}
          </section>
        )}
        {(page > 0 || more) && (
          <div className="row spread pager">
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button disabled={!more} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        )}
      </main>
      {upload && <Upload user={user} close={() => setUpload(false)} />}
    </>
  );
}

function App() {
  const [user, setUser] = useState<User>();
  const [setup, setSetup] = useState<boolean>();
  const [error, setError] = useState("");
  const snapshot = location.pathname.match(/^\/s\/([\da-f-]+)\/(\d+)$/);
  const artifact = location.pathname.match(/^\/a\/([\da-f-]+)$/);
  useEffect(() => {
    if (snapshot) return;
    api<User>("/auth/me")
      .then(setUser)
      .catch(async (e) => {
        if (!(e instanceof RequestError && e.status === 401)) throw e;
        setSetup((await api<{ setup: boolean }>("/auth/setup")).setup);
      })
      .catch((e) => setError(e.message));
  }, []);
  if (snapshot) return <Review path={"/shared/" + snapshot[1] + "/" + snapshot[2]} />;
  if (error) return <p role="alert">{error}</p>;
  if (!user) return setup === undefined ? null : <Login setup={setup} />;
  return artifact ? <Review path={"/artifacts/" + artifact[1]} user={user} /> : <Library user={user} />;
}

createRoot(document.getElementById("root")!).render(<App />);
