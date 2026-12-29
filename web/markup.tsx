import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { MessageCirclePlus, MousePointer2, Scan, Group, TextSelect, Check, X } from "lucide-react";
import { point as pointSchema } from "../server/annotations.js";
import type { Anchor, Point, Thread } from "./api.js";
import type { Discussion } from "./preview.js";

type Mode = "interact" | "pin" | "area" | "group" | "quote";
type Pin = { anchor: Point; thread?: Thread; number?: number };

function points(anchor?: Anchor | null): Point[] {
  if (!anchor) return [];
  if ("points" in anchor) return anchor.points;
  return "x" in anchor ? [anchor] : [];
}

// Only send coordinates and the element path into the untrusted preview.
function geometry({ x, y, tag, dx, dy, path, width, height }: Point) {
  return { x, y, tag, dx, dy, path, width, height };
}

function box(a: Point, b: Point): Point {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}
function rect(a: Point) {
  return {
    left: a.x * 100 + "%",
    top: a.y * 100 + "%",
    width: (a.width || 0) * 100 + "%",
    height: (a.height || 0) * 100 + "%",
  };
}
function coordinate(e: React.PointerEvent<HTMLDivElement>) {
  const bounds = e.currentTarget.getBoundingClientRect();
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return {
    x: clamp((e.clientX - bounds.left) / bounds.width),
    y: clamp((e.clientY - bounds.top) / bounds.height),
  };
}

export function useMarkup(
  format: string,
  version: number,
  frame: React.RefObject<HTMLIFrameElement | null>,
  discussion: Discussion | undefined,
  leaveFull: () => void,
) {
  const canPin = format === "HTML" || format === "Image";
  const canQuote = ["HTML", "Text", "Markdown"].includes(format);
  const [mode, setMode] = useState<Mode>("interact");
  const [group, setGroup] = useState<Point[]>([]);
  const start = useRef<Point | null>(null);
  const [area, setArea] = useState<Point | null>(null);
  const [ready, setReady] = useState(false);
  const [positions, setPositions] = useState<Point[]>([]);
  const serial = useRef(0);
  const pending = useRef(new Map<string, (point?: Point) => void>());
  const pins = useMemo(() => {
    const visible: Pin[] = [];
    discussion?.threads.forEach((thread, i) => {
      if (thread.version === version)
        for (const anchor of points(thread.anchor)) visible.push({ anchor, thread, number: i + 1 });
    });
    for (const anchor of [...points(discussion?.draft), ...group]) visible.push({ anchor });
    return visible;
  }, [discussion?.threads, discussion?.draft, version, group]);

  function switchTo(next: Mode) {
    pending.current.clear();
    setMode(next);
    setArea(null);
    setGroup([]);
    start.current = null;
  }
  function place(anchor: Anchor) {
    discussion?.place(anchor);
    switchTo("interact");
    leaveFull();
  }
  function relay(data: object) {
    frame.current?.contentWindow?.postMessage(data, "*");
  }
  function pick(p: Point) {
    const accept = (point: Point) => {
      if (mode === "group") setGroup((list) => (list.length < 8 ? [...list, point] : list));
      else place(point);
    };
    if (!ready) return accept(p);
    // A document can ignore the bridge. Fall back to the raw coordinates.
    const request = String(++serial.current);
    const finish = (extra?: Point) => {
      if (!pending.current.delete(request)) return;
      accept({ ...extra, ...p });
    };
    pending.current.set(request, finish);
    relay({ type: "pick", request, ...p });
    window.setTimeout(() => finish(), 350);
  }

  useEffect(() => () => pending.current.clear(), []);
  useEffect(() => {
    if (!discussion || format !== "HTML") return;
    function receive(event: MessageEvent) {
      if (!event.source || event.source !== frame.current?.contentWindow) return;
      const m = event.data;
      if (m?.type === "ready") setReady(true);
      if (
        m?.type === "layout" &&
        Array.isArray(m.positions) &&
        m.positions.length === pins.length &&
        m.positions.every((p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
      ) {
        setPositions(m.positions.map(({ x, y }: Point) => ({ x, y })));
      }
      if (m?.type === "point" && pending.current.has(m.request)) {
        const parsed = pointSchema.safeParse(m.anchor);
        if (!parsed.success) return;
        const { width, height, quote, ...point } = parsed.data;
        pending.current.get(m.request)?.(point);
      }
      if (m?.type === "quote" && mode === "quote" && typeof m.quote === "string" && m.quote.trim()) {
        const parsed = pointSchema.safeParse(m.anchor);
        if (parsed.success) place({ ...parsed.data, quote: m.quote.trim().slice(0, 1000) });
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [pins, discussion, mode, format]);
  useEffect(() => {
    if (ready) relay({ type: "track", pins: pins.map((p) => geometry(p.anchor)) });
  }, [pins, ready]);
  useEffect(() => {
    if (ready) relay({ type: "quote-mode", active: mode === "quote" });
  }, [mode, ready]);
  const focused = discussion?.focused;
  useEffect(() => {
    const anchor = points(focused?.anchor)[0];
    if (ready && anchor && focused?.version === version) relay({ type: "focus", anchor: geometry(anchor) });
  }, [ready, focused?.id, version]);

  function selectText(e: React.MouseEvent) {
    if (mode !== "quote" || format === "HTML") return;
    const selection = window.getSelection();
    const root = e.currentTarget.querySelector(".scroll");
    if (!selection?.rangeCount || !root) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const quote = selection.toString().trim().slice(0, 1000);
    if (!quote) return;
    if (format === "Text") {
      const line = range.startContainer.parentElement?.closest("[id^=line-]");
      if (line) return place({ line: Number(line.id.slice(5)), quote });
    }
    const prefix = document.createRange();
    prefix.selectNodeContents(root);
    prefix.setEnd(range.startContainer, range.startOffset);
    place({ quote, offset: prefix.toString().length });
  }

  const controls = discussion && (canPin || canQuote) && (
    <div className="segmented row markup">
      {(
        [
          ["interact", MousePointer2, "Interact", "", true],
          ["pin", MessageCirclePlus, "Place a pin", "Pin", canPin],
          ["area", Scan, "Draw an area", "Area", canPin],
          ["group", Group, "Group pins", "Group", canPin],
          ["quote", TextSelect, "Quote selected text", "Quote", canQuote],
        ] as const
      ).map(
        ([tool, Icon, title, label, enabled]) =>
          enabled && (
            <button
              key={tool}
              title={title}
              aria-label={title}
              aria-pressed={mode === tool}
              className={mode === tool ? "chosen" : ""}
              onClick={() => switchTo(mode === tool ? "interact" : tool)}
            >
              <Icon />
              {label && <span>{label}</span>}
            </button>
          ),
      )}
    </div>
  );
  const layer = canPin && discussion && (
    <>
      {pins.map(({ anchor, thread, number }, i) => {
        const { x, y } = positions[i] ?? anchor;
        const active = !thread || focused?.id === thread.id;
        return (
          <Fragment key={(thread?.id || "draft") + i}>
            {anchor.width && (
              <div className={"outline " + (active ? "active" : "")} style={rect({ ...anchor, x, y })} />
            )}
            {x >= 0 && x <= 1 && y >= 0 && y <= 1 && (
              <button
                className={"pin " + (active ? "active" : "")}
                style={{
                  left: `clamp(4px, ${x * 100}%, 100% - 27px)`,
                  top: `clamp(29px, ${y * 100}%, 100% - 1px)`,
                }}
                title={thread?.messages[0].body || "New pin"}
                onClick={() => {
                  if (thread) discussion.choose(thread);
                }}
              >
                {number ?? "+"}
              </button>
            )}
          </Fragment>
        );
      })}
      {mode !== "interact" && mode !== "quote" && (
        <div
          className="target"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = coordinate(e);
          }}
          onPointerMove={(e) => {
            if (start.current && mode === "area") setArea(box(start.current, coordinate(e)));
          }}
          onPointerCancel={() => {
            start.current = null;
            setArea(null);
          }}
          onPointerUp={(e) => {
            if (!start.current || !e.isPrimary) return;
            const from = start.current;
            start.current = null;
            setArea(null);
            if (mode !== "area") return pick(from);
            const region = box(from, coordinate(e));
            if ((region.width ?? 0) > 0.002 && (region.height ?? 0) > 0.002) pick(region);
          }}
        />
      )}
      {area && <div className="outline active" style={rect(area)} />}
    </>
  );
  const prompt = (mode === "group" || mode === "quote" || mode === "area") && (
    <div className={"row tool-hint " + mode}>
      {mode === "group" ? (
        <>
          Select 2–8 pins · {group.length}
          <button className="primary" disabled={group.length < 2} onClick={() => place({ points: group })}>
            <Check />
            Done
          </button>
        </>
      ) : mode === "quote" ? (
        "Select text to quote"
      ) : (
        "Drag to mark an area"
      )}
      <button className="icon" title="Cancel annotation" onClick={() => switchTo("interact")}>
        <X />
      </button>
    </div>
  );
  return { layer, controls, prompt, selectText, reset: () => switchTo("interact") };
}
