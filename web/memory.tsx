import { useEffect, useState } from "react";
import { History, Pencil, Plus, X } from "lucide-react";
import { type Item, api, RequestError } from "./api.js";
import { Modal, useAction } from "./common.js";

type Content = {
  purpose: string;
  constraints: string;
  decisions: { decision: string; reason: string }[];
  sources: string;
};
type Snapshot = Content & {
  revision: number;
  version: number;
  name: string | null;
  agent: string | null;
  created: string | null;
};
type Context = { version: number; can_edit: boolean; memory: Snapshot };
type Draft = Content & { base_version: number; base_revision: number };
type Page = { items: Snapshot[]; more: boolean };

function Credit({ saved }: { saved: Snapshot }) {
  return (
    <>
      <b>
        Revision {saved.revision} · file v{saved.version}
      </b>
      <small>
        Saved by {saved.name} {saved.created && "· " + new Date(saved.created).toLocaleString()}
      </small>
      {saved.agent && <small>Agent label · {saved.agent}</small>}
    </>
  );
}

function Contents({ saved }: { saved: Snapshot }) {
  const { purpose, constraints, decisions, sources } = saved;
  return (
    <div className="memory-contents">
      {purpose && (
        <section>
          <h3>Purpose</h3>
          <p>{purpose}</p>
        </section>
      )}
      {constraints && (
        <section>
          <h3>Constraints</h3>
          <p>{constraints}</p>
        </section>
      )}
      {decisions.length > 0 && (
        <section>
          <h3>Decisions</h3>
          {decisions.map(({ decision, reason }, index) => (
            <div className="decision" key={index}>
              <b>{decision}</b>
              <p>{reason}</p>
            </div>
          ))}
        </section>
      )}
      {sources && (
        <section>
          <h3>Sources</h3>
          <p>{sources}</p>
        </section>
      )}
      {!purpose && !constraints && !sources && !decisions.length && (
        <p>
          {saved.revision
            ? "This revision is empty."
            : "No memory yet. The owner and editors can record the purpose, constraints and reasons behind decisions here."}
        </p>
      )}
    </div>
  );
}

function HistoryList({ path, back }: { path: string; back: () => void }) {
  const [history, setHistory] = useState<Page & { page: number }>();
  const { busy, error, run } = useAction();
  function load(page: number) {
    run(async () => {
      const data = await api<Page>(path + "/memory?page=" + page);
      setHistory({ ...data, page });
    });
  }
  useEffect(() => {
    load(0);
  }, []);
  return (
    <>
      <div className="row spread">
        <h3>Memory history</h3>
        <button onClick={back}>Current memory</button>
      </div>
      {error}
      {!history && busy && <p role="status">Loading history…</p>}
      {history?.items.map((entry) => (
        <details key={entry.revision}>
          <summary>
            <Credit saved={entry} />
          </summary>
          <Contents saved={entry} />
        </details>
      ))}
      {history && (history.more || history.page > 0) && (
        <div className="row spread">
          <button disabled={busy || !history.page} onClick={() => load(history.page - 1)}>
            Previous
          </button>
          <span>Page {history.page + 1}</span>
          <button disabled={busy || !history.more} onClick={() => load(history.page + 1)}>
            Next
          </button>
        </div>
      )}
    </>
  );
}

function Fields({ draft, update }: { draft: Draft; update: (next: Draft) => void }) {
  const { decisions } = draft;
  const fields = {
    purpose: ["Purpose", "What is this artifact for?"],
    constraints: ["Constraints", "What must stay the same?"],
    sources: ["Sources", "Where can a teammate find more context?"],
  };
  function field(key: keyof typeof fields) {
    const [label, placeholder] = fields[key];
    return (
      <div className="memory-field">
        <label htmlFor={key}>{label}</label>
        <textarea
          id={key}
          value={draft[key]}
          maxLength={2000}
          placeholder={placeholder}
          onChange={(event) => update({ ...draft, [key]: event.target.value })}
        />
      </div>
    );
  }
  return (
    <>
      {field("purpose")}
      {field("constraints")}
      {decisions.map((entry, index) => (
        <div key={index} className="decision">
          <div className="row spread">
            <label htmlFor={"decision-" + index}>Decision {index + 1}</label>
            <button
              type="button"
              className="icon"
              title={"Remove decision " + (index + 1)}
              onClick={() => update({ ...draft, decisions: decisions.filter((_, i) => i !== index) })}
            >
              <X />
            </button>
          </div>
          {(["decision", "reason"] as const).map((key) => (
            <div key={key}>
              {key === "reason" && <label htmlFor={"reason-" + index}>Reason {index + 1}</label>}
              <textarea
                id={key + "-" + index}
                required
                maxLength={500}
                value={entry[key]}
                onChange={(event) =>
                  update({
                    ...draft,
                    decisions: decisions.with(index, { ...entry, [key]: event.target.value }),
                  })
                }
              />
            </div>
          ))}
        </div>
      ))}
      <div className="row spread">
        <button
          type="button"
          disabled={decisions.length >= 12}
          onClick={() => update({ ...draft, decisions: [...decisions, { decision: "", reason: "" }] })}
        >
          <Plus />
          Add decision
        </button>
        <small>{decisions.length} of 12</small>
      </div>
      {field("sources")}
    </>
  );
}

// Keep an unsaved draft in this review tab when the dialog closes. Only an explicit
// reconciliation can change either base while editing.
export function Memory({
  item,
  current,
  open,
  close,
}: {
  item: Item;
  current: number;
  open: boolean;
  close: () => void;
}) {
  const path = "/artifacts/" + item.id;
  const [context, setContext] = useState<Context>();
  const [draft, setDraft] = useState<Draft>();
  const [history, setHistory] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { busy, error, run } = useAction();
  const reload = () => setAttempt((n) => n + 1);

  useEffect(() => {
    if (!open) {
      setHistory(false);
      setContext(undefined);
      return;
    }
    let active = true;
    api<Context>(path + "/context")
      .then((result) => {
        if (!active) return;
        setContext(result);
        setConflict(false);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [item, open, path, attempt]);

  if (!open) return null;
  const saved = context?.memory;
  const canEdit = item.can_edit && context?.can_edit;
  const stale = draft && (draft.base_version !== context?.version || draft.base_revision !== saved?.revision);
  const incomplete = draft?.decisions.some((entry) => !entry.decision.trim() || !entry.reason.trim());
  const canSave = canEdit && !busy && !stale && !conflict && !failed && !incomplete;
  const latest = context && (
    <a href={"/a/" + item.id + "?v=" + context.version} target="_blank" rel="noreferrer">
      Review file v{context.version} ↗
    </a>
  );

  function save(data: Draft) {
    run(async () => {
      try {
        const memory = await api<Snapshot>(path + "/memory", "PUT", data);
        setContext((previous) => previous && { ...previous, version: memory.version, memory });
        setDraft(undefined);
        reload();
      } catch (e) {
        if (e instanceof RequestError && e.status === 409) {
          setConflict(true);
          reload();
        } else throw e;
      }
    });
  }

  return (
    <Modal title="Memory" close={close}>
      <section className="memory">
        <p className="notice">
          {item.visibility === "private"
            ? "Only the owner and named editors can read memory. Sharing with the workspace makes every revision visible to all members."
            : "All workspace members can read every memory revision."}{" "}
          Guests can’t see memory.
        </p>
        {failed && (
          <div className="row spread">
            <p role="alert">Couldn’t refresh memory.</p>
            <button onClick={reload}>Retry</button>
          </div>
        )}
        {!context || !saved ? (
          !failed && <p role="status">Loading memory…</p>
        ) : history ? (
          <HistoryList path={path} back={() => setHistory(false)} />
        ) : draft ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave) save(draft);
            }}
          >
            <div>
              <b>
                Draft · file v{draft.base_version} · revision {draft.base_revision}
              </b>
              <small>Each save adds a full memory revision. Restoring a file leaves memory unchanged.</small>
            </div>
            <fieldset disabled={busy || !canEdit}>
              <Fields draft={draft} update={setDraft} />
            </fieldset>
            {!canEdit ? (
              <p role="alert">You no longer have permission to save memory.</p>
            ) : conflict ? (
              <p role="alert">
                The file or memory changed.{" "}
                {failed
                  ? "Retry to compare the latest version with your draft."
                  : "Loading the latest version…"}
              </p>
            ) : (
              stale && (
                <section className="reconcile">
                  <b role="alert">The file or memory changed. Your draft is intact.</b>
                  <p>
                    Compare the latest version with your draft above. Copy over any changes you want to keep.
                    Saving will replace the full memory.
                  </p>
                  {latest}
                  {saved.revision > 0 && (
                    <div>
                      <Credit saved={saved} />
                    </div>
                  )}
                  <Contents saved={saved} />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        base_version: context.version,
                        base_revision: saved.revision,
                      })
                    }
                  >
                    Use latest as base
                  </button>
                </section>
              )
            )}
            <div className="row spread">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirm("Discard your unsaved memory changes?")) setDraft(undefined);
                }}
              >
                Discard draft
              </button>
              <button className="primary" disabled={!canSave}>
                Save memory
              </button>
            </div>
            {error}
          </form>
        ) : (
          <>
            {saved.revision > 0 && (
              <div>
                <Credit saved={saved} />
              </div>
            )}
            <Contents saved={saved} />
            {current !== context.version && <p>Memory follows the artifact across versions. {latest}</p>}
            <div className="row spread">
              {saved.revision > 0 && (
                <button onClick={() => setHistory(true)}>
                  <History />
                  Memory history
                </button>
              )}
              {canEdit && current === context.version && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    setDraft({
                      base_version: context.version,
                      base_revision: saved.revision,
                      purpose: saved.purpose,
                      constraints: saved.constraints,
                      decisions: saved.decisions,
                      sources: saved.sources,
                    })
                  }
                >
                  <Pencil />
                  Edit memory
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </Modal>
  );
}
