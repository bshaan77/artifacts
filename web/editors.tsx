import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { type Item, api, post } from "./api.js";
import { Avatar, useAction } from "./common.js";

type Editor = { id: string; name: string; email: string; active: boolean };

export function Editors({ item, refresh }: { item: Item; refresh: () => Promise<void> }) {
  const path = "/artifacts/" + item.id + "/editors";
  const [editors, setEditors] = useState<Editor[]>();
  const [email, setEmail] = useState("");
  const [failed, setFailed] = useState(false);
  const { run, busy, error } = useAction();

  useEffect(() => {
    let active = true;
    api<Editor[]>(path)
      .then((list) => {
        if (!active) return;
        setFailed(false);
        setEditors(list);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [path, item]);

  return (
    <section className="editors">
      <h3>Named editors</h3>
      <p>
        Editors and their agents can publish versions and edit memory. Only you manage sharing and restores.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            await post(path, { email: email.trim() });
            setEmail("");
            await refresh();
          });
        }}
      >
        <label htmlFor="editor-email">Editor email</label>
        <small id="email-hint">
          Enter an active member’s exact email. Members supply their own addresses, so check with them first.
        </small>
        <div className="row">
          <input
            type="email"
            required
            id="editor-email"
            autoComplete="off"
            aria-describedby="email-hint"
            placeholder="maya@example.com"
            maxLength={254}
            value={email}
            disabled={busy}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button disabled={busy || !email.trim()}>
            <UserPlus />
            Add editor
          </button>
        </div>
        {error}
      </form>
      {failed ? (
        <div className="row spread">
          <p role="alert">Couldn’t load editors.</p>
          <button onClick={refresh}>Retry</button>
        </div>
      ) : !editors ? (
        <small role="status">Loading editors…</small>
      ) : (
        editors.length > 0 && (
          <>
            <small>
              {item.visibility === "private"
                ? "Removing an editor ends access to this private artifact for their account and agents. Guest links still work."
                : "After removal, active members and their agents can still view, comment and read memory."}
            </small>
            {editors.map((editor) => (
              <div key={editor.id} className="row record">
                <Avatar name={editor.name} />
                <div className="grow">
                  <b>{editor.name}</b>
                  {!editor.active && <small>Inactive</small>}
                  <small>{editor.email}</small>
                </div>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(path + "/" + editor.id, "DELETE");
                      await refresh();
                    })
                  }
                >
                  Remove editor
                </button>
              </div>
            ))}
          </>
        )
      )}
    </section>
  );
}
