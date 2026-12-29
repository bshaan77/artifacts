import { useEffect, useRef, useState } from "react";
import { Columns2, Layers, X, ArrowUpRight, Link2, Unlink } from "lucide-react";
import { type Artifact, type Thread, kind } from "./api.js";
import { Preview } from "./preview.js";

function scrollFraction(element: HTMLElement) {
  const max = element.scrollHeight - element.clientHeight;
  return max > 0 ? element.scrollTop / max : 0;
}

function useScrollSync(enabled: boolean) {
  const panes = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = panes.current;
    if (!root || !enabled) return;
    const pair = Array.from(root.querySelectorAll<HTMLElement>(".compare-pane"));
    const sync = (source: HTMLElement, ratio: number) => {
      if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return;
      const target = pair.find((node) => node !== source);
      const scroller = target?.querySelector<HTMLElement>(".scroll,.pdf");
      if (scroller && Math.abs(scrollFraction(scroller) - ratio) > 0.002)
        scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight);
      target?.querySelector("iframe")?.contentWindow?.postMessage({ type: "sync-scroll", ratio }, "*");
    };
    function receive(e: MessageEvent) {
      if (!e.source || e.data?.type !== "scroll") return;
      const source = pair.find((node) => node.querySelector("iframe")?.contentWindow === e.source);
      if (source) sync(source, e.data.ratio);
    }
    function scroll(e: Event) {
      const element = e.target;
      if (!(element instanceof HTMLElement) || !element.matches(".scroll,.pdf")) return;
      const source = element.closest<HTMLElement>(".compare-pane");
      if (source) sync(source, scrollFraction(element));
    }
    root.addEventListener("scroll", scroll, true);
    window.addEventListener("message", receive);
    return () => {
      root.removeEventListener("scroll", scroll, true);
      window.removeEventListener("message", receive);
    };
  }, [enabled]);
  return panes;
}

interface Props {
  item: Artifact;
  current: number;
  threads: Thread[];
  close: () => void;
  open: (version: number) => void;
}

export function Compare({ item, current, threads, close, open }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pair, setPair] = useState<[number, number]>([
    current === item.version ? current - 1 : current,
    item.version,
  ]);
  const [wipe, setWipe] = useState(false);
  const [split, setSplit] = useState(50);
  const [sync, setSync] = useState(true);
  const versions = pair.map((n) => item.versions.find((v) => v.version === n)!);
  const canWipe = versions.every((v) => !["File", "Audio", "Video"].includes(kind(v.filename)));
  const overlay = wipe && canWipe;
  const panes = useScrollSync(sync);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog className="comparison" aria-label="Compare versions" ref={dialog} onCancel={close}>
      <div className="compare-head row">
        <strong className="grow">{item.title}</strong>
        <div className="row segmented">
          <button className={!overlay ? "chosen" : ""} onClick={() => setWipe(false)}>
            <Columns2 />
            Side by side
          </button>
          <button className={overlay ? "chosen" : ""} disabled={!canWipe} onClick={() => setWipe(true)}>
            <Layers />
            Overlay
          </button>
        </div>
        <button
          title="Sync scrolling"
          aria-pressed={sync}
          className={"icon " + (sync ? "chosen" : "")}
          onClick={() => setSync(!sync)}
        >
          {sync ? <Link2 /> : <Unlink />}
        </button>
        <button className="icon" title="Close comparison" onClick={close}>
          <X />
        </button>
      </div>
      <div className="compare-labels">
        {versions.map((rev, index) => {
          const count = threads.filter((t) => t.version === rev.version && !t.resolved).length;
          const resolved = threads.filter((t) => t.resolved_version === rev.version).length;
          return (
            <div key={index} className="row">
              <select
                aria-label={index === 0 ? "Before version" : "After version"}
                value={rev.version}
                onChange={(e) => {
                  const version = Number(e.target.value);
                  setPair(index === 0 ? [version, pair[1]] : [pair[0], version]);
                }}
              >
                {item.versions.map((v) => (
                  <option key={v.version} value={v.version} disabled={v.version === pair[1 - index]}>
                    v{v.version}
                    {v.version === item.version ? " · Latest" : ""}
                  </option>
                ))}
              </select>
              <div className="grow">
                <strong>{rev.note || rev.filename}</strong>
                <small>
                  {count} open{resolved > 0 && " · " + resolved + " resolved here"}
                </small>
              </div>
              <button title={"Open v" + rev.version} className="icon" onClick={() => open(rev.version)}>
                <ArrowUpRight />
              </button>
            </div>
          );
        })}
      </div>
      <div className={"compare-panes " + (overlay ? "overlay" : "")} ref={panes}>
        {versions.map((rev, index) => (
          <div
            key={rev.version}
            className="compare-pane"
            style={overlay && index === 1 ? { clipPath: `inset(0 0 0 ${split}%)` } : undefined}
          >
            <Preview revision={rev} path={`/artifacts/${item.id}/versions/${rev.version}`} comparing />
          </div>
        ))}
        {overlay && (
          <>
            <div className="divider" style={{ left: split + "%" }} />
            <input
              type="range"
              min="0"
              max="100"
              value={split}
              aria-label="Reveal before version"
              onChange={(e) => setSplit(Number(e.target.value))}
            />
          </>
        )}
      </div>
    </dialog>
  );
}
