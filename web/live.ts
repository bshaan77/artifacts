import { useEffect, useEffectEvent } from "react";
import { request, RequestError } from "./api.js";

// Use fetch so the link key stays in a header, including on reconnection.
export interface Presence {
  key: string;
  name: string;
  agent: boolean;
  version: number;
  activity: string;
  point?: import("./api.js").Point;
}
export function useLive(path: string, reload: () => void, presence?: (value: Presence) => void) {
  const receive = useEffectEvent((value: Presence) => presence?.(value));
  const refresh = useEffectEvent(reload);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let retry: number;
    let update: number;
    function queue() {
      if (signal.aborted) return;
      window.clearTimeout(update);
      update = window.setTimeout(() => refresh(), 60);
    }
    async function subscribe() {
      try {
        const response = await request(path + "/events", "GET", undefined, signal);
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        while (!signal.aborted) {
          const next = await reader.read();
          if (next.done) break;
          buffer += next.value;
          const events = buffer.split("\n\n");
          buffer = events.pop()!;
          for (const event of events) {
            if (event.startsWith("data:")) queue();
            const prefix = "event: presence\ndata: ";
            if (event.startsWith(prefix)) receive(JSON.parse(event.slice(prefix.length)));
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RequestError && [401, 403, 404].includes(error.status)) {
          queue();
          return;
        }
      }
      if (signal.aborted) return;
      queue();
      retry = window.setTimeout(subscribe, 3000);
    }
    void subscribe();
    // Recover after background suspension or a proxy that buffers event streams.
    const fallback = window.setInterval(() => {
      if (!document.hidden) queue();
    }, 30000);
    window.addEventListener("focus", queue);
    return () => {
      controller.abort();
      window.clearTimeout(update);
      window.clearTimeout(retry);
      window.clearInterval(fallback);
      window.removeEventListener("focus", queue);
    };
  }, [path]);
}
