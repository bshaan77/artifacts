import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Bot, MousePointer2, MousePointer2Off, Users } from "lucide-react";
import { cursor } from "../server/annotations.js";
import type { Presence } from "./live.js";
import { type Point, post } from "./api.js";
import { Avatar } from "./common.js";

export function createRoom(path: string) {
  let version = 0;
  const listeners = new Set<() => void>();
  const peers = new Map<string, Presence & { until: number }>();
  let snapshot: Presence[] = [];
  function update() {
    snapshot = [...peers.values()];
    for (const render of listeners) render();
  }
  let enabled = false;
  let next: Point | undefined;
  let moving = false;
  let sending = false;
  let last = 0;
  function flush() {
    if (!enabled || document.hidden || sending || (!moving && Date.now() - last < 8000)) return;
    moving = false;
    sending = true;
    last = Date.now();
    void post(path + "/presence", { version, point: next })
      .catch(() => {})
      .finally(() => {
        sending = false;
      });
    next = undefined;
  }
  return {
    get version() {
      return version;
    },
    view(n: number) {
      version = n;
      last = 0;
      next = undefined;
      moving = false;
      update();
    },
    getSnapshot: () => snapshot,
    subscribe(render: () => void) {
      listeners.add(render);
      return () => {
        listeners.delete(render);
      };
    },
    receive(value: Presence) {
      if (!enabled) return;
      peers.set(value.key, { ...value, until: Date.now() + (value.agent ? 18000 : 20000) });
      update();
    },
    move(point?: Point) {
      next = point;
      moving = true;
    },
    join() {
      enabled = true;
      flush();
      const sender = setInterval(flush, 120);
      const timer = setInterval(() => {
        for (const [id, value] of peers) if (value.until < Date.now()) peers.delete(id);
        if (peers.size !== snapshot.length) update();
      }, 1000);
      return () => {
        enabled = false;
        clearInterval(timer);
        clearInterval(sender);
        peers.clear();
        update();
      };
    },
  };
}
export type Room = ReturnType<typeof createRoom>;

function color(peer: Presence) {
  if (peer.agent) return "var(--pine)";
  return ["#be462c", "#187c6b", "#146ac4", "#b53878"][parseInt(peer.key[0], 16) % 4];
}

function People({ room }: { room: Room }) {
  const all = useSyncExternalStore(room.subscribe, room.getSnapshot);
  return (
    <>
      <span className="people">
        {all.slice(0, 3).map((peer) => (
          <span key={peer.key} title={peer.name + " · " + peer.activity + " v" + peer.version}>
            {peer.agent ? (
              <span className="avatar bot">
                <Bot />
              </span>
            ) : (
              <Avatar name={peer.name} />
            )}
          </span>
        ))}
      </span>
      <details className="presence">
        <summary title="Live reviewers">
          <Users />
          {all.length + 1}
          <span className="live-label">live</span>
        </summary>
        <div>
          <strong>Live reviewers</strong>
          <small>You · v{room.version}</small>
          {all.map((peer) => (
            <p key={peer.key}>
              <b style={{ color: color(peer) }}>
                {peer.name}
                {peer.agent ? " · Agent" : ""}
              </b>
              <small>
                {peer.activity} · v{peer.version}
              </small>
            </p>
          ))}
          <small>Only workspace members see activity. Cursors disappear after a pause.</small>
        </div>
      </details>
    </>
  );
}

export function LiveControls({ room, toggle }: { room?: Room; toggle: () => void }) {
  return (
    <div className="row live-controls">
      {room && <People room={room} />}
      <button
        className="icon"
        title={room ? "Turn off live cursors" : "Turn on live cursors"}
        aria-pressed={!!room}
        onClick={toggle}
      >
        {room ? <MousePointer2 /> : <MousePointer2Off />}
      </button>
    </div>
  );
}

export function Cursors({
  room,
  frame,
  canvas,
  bounds,
}: {
  room: Room;
  frame: React.RefObject<HTMLIFrameElement | null>;
  canvas: React.RefObject<HTMLDivElement | null>;
  bounds?: { x: number; y: number; width: number; height: number };
}) {
  const peers = useSyncExternalStore(room.subscribe, room.getSnapshot);
  const visible = useMemo(() => peers.filter((p) => p.version === room.version && p.point), [peers, room]);
  const [positions, setPositions] = useState<Point[]>([]);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    function move(event: PointerEvent) {
      if (!element || !event.isTrusted) return;
      const box = element.getBoundingClientRect();
      const x = (event.clientX - box.left - (bounds?.x || 0)) / (bounds?.width || box.width);
      const y = (event.clientY - box.top - (bounds?.y || 0)) / (bounds?.height || box.height);
      room.move(x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : undefined);
    }
    const leave = () => room.move();
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerleave", leave);
    return () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerleave", leave);
    };
  }, [room, bounds]);
  useEffect(() => {
    function enable() {
      frame.current?.contentWindow?.postMessage({ type: "presence", enabled: true }, "*");
    }
    function receive(event: MessageEvent) {
      if (!event.source || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === "ready") enable();
      if (event.data?.type === "cursor") {
        const result = cursor.safeParse(event.data.point);
        if (result.success) room.move(result.data);
      }
      if (event.data?.type === "cursor-layout") {
        const p = event.data.positions;
        if (
          Array.isArray(p) &&
          p.length === visible.length &&
          p.every((a) => Number.isFinite(a?.x) && Number.isFinite(a?.y))
        )
          setPositions(p);
      }
    }
    window.addEventListener("message", receive);
    enable();
    return () => {
      window.removeEventListener("message", receive);
      frame.current?.contentWindow?.postMessage({ type: "presence", enabled: false }, "*");
    };
  }, [room, visible.length]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { type: "cursors", points: visible.map((peer) => peer.point) },
      "*",
    );
  }, [visible]);
  return (
    <div
      className="pointers"
      style={bounds && { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    >
      {visible.map((peer, i) => {
        const { x, y } = positions[i] ?? peer.point!;
        if (x < 0 || x > 1 || y < 0 || y > 1) return null;
        const hue = color(peer);
        return (
          <div
            key={peer.key}
            className={"pointer " + (x > 0.77 ? "west " : "") + (y > 0.87 ? "north" : "")}
            style={{ left: x * 100 + "%", top: y * 100 + "%", color: hue }}
          >
            <MousePointer2 fill={hue} stroke="white" />
            <span style={{ background: hue }}>
              {peer.agent && <Bot />}
              {peer.name}
              {peer.agent && " · " + peer.activity}
            </span>
          </div>
        );
      })}
    </div>
  );
}
