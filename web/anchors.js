// Runs inside the preview sandbox. No thread or account data is needed.
(() => {
  const clamp = (n) => Math.max(0, Math.min(1, n));
  let pins = [];
  let quoting = false;
  let pending = false;
  function point(x, y, width = 0, height = 0) {
    const cx = x + width / 2,
      cy = y + height / 2;
    let target = document.elementFromPoint(cx * innerWidth, cy * innerHeight);
    if (width && height) {
      while (target?.parentElement && target !== document.body) {
        const r = target.getBoundingClientRect();
        if (r.width + 16 >= width * innerWidth && r.height + 16 >= height * innerHeight) break;
        target = target.parentElement;
      }
    }
    if (!target || target === document.documentElement) return { x, y };
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x, y };
    const path = [];
    for (let element = target; element && element !== document.body; element = element.parentElement) {
      if (!element.parentElement || path.length >= 32) return { x, y };
      const index = Array.prototype.indexOf.call(element.parentElement.children, element);
      path.unshift(index);
    }
    const direct = target.getAttribute("aria-label");
    const content = target.innerText?.trim().replace(/\s+/g, " ") || "";
    const label = direct?.slice(0, 160) || (content.length <= 100 ? content : "");
    const selector = target.id
      ? "#" + CSS.escape(target.id)
      : target.localName +
        Array.from(target.classList)
          .map((c) => "." + CSS.escape(c))
          .join("");
    return {
      label,
      selector: selector.slice(0, 300),
      viewport: {
        width: innerWidth,
        height: innerHeight,
        scrollX: Math.max(0, Math.round(scrollX)),
        scrollY: Math.max(0, Math.round(scrollY)),
      },
      x,
      y,
      path,
      tag: target.localName.slice(0, 64),
      dx: clamp((cx * innerWidth - rect.left) / rect.width),
      dy: clamp((cy * innerHeight - rect.top) / rect.height),
    };
  }
  function locate(pin) {
    if (!pin.path || pin.dx === undefined || pin.dy === undefined) return null;
    const element = pin.path.reduce((node, index) => node?.children[index], document.body);
    return element?.localName === pin.tag ? element : null;
  }
  let cursors = [];
  function locatePoint(pin) {
    const target = locate(pin);
    if (!target) return { x: pin.x, y: pin.y };
    const rect = target.getBoundingClientRect();
    return {
      x: (rect.left + pin.dx * rect.width) / innerWidth - (pin.width || 0) / 2,
      y: (rect.top + pin.dy * rect.height) / innerHeight - (pin.height || 0) / 2,
    };
  }
  function drawCursors() {
    if (cursors.length)
      parent.postMessage({ type: "cursor-layout", positions: cursors.map(locatePoint) }, "*");
  }
  function project() {
    pending = false;
    drawCursors();
    parent.postMessage({ type: "layout", positions: pins.map(locatePoint) }, "*");
  }
  function schedule() {
    if (pending || (!pins.length && !cursors.length)) return;
    pending = true;
    requestAnimationFrame(project);
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (!data) return;
    if (data.type === "cursors") {
      cursors = data.points;
      drawCursors();
    }
    if (data.type === "presence") broadcast = data.enabled;
    if (data.type === "quote-mode") quoting = data.active;
    if (data.type === "sync-scroll") {
      const y = data.ratio * Math.max(0, document.documentElement.scrollHeight - innerHeight);
      if (Math.abs(scrollY - y) > 1) scrollTo({ top: y, behavior: "instant" });
    }
    if (data.type === "pick")
      parent.postMessage(
        { type: "point", request: data.request, anchor: point(data.x, data.y, data.width, data.height) },
        "*",
      );
    if (data.type === "track") {
      pins = data.pins;
      schedule();
    }
    if (data.type === "focus") locate(data.anchor)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  let broadcast = false;
  let latest = null;
  let sending = false;
  addEventListener("pointermove", (event) => {
    if (!broadcast || !event.isTrusted) return;
    latest = event;
    if (sending) return;
    sending = true;
    setTimeout(() => {
      sending = false;
      if (!broadcast) return;
      const { x, y, tag, dx, dy, path } = point(
        clamp(latest.clientX / innerWidth),
        clamp(latest.clientY / innerHeight),
      );
      parent.postMessage({ type: "cursor", point: { x, y, tag, dx, dy, path } }, "*");
    }, 50);
  });
  addEventListener("pointerup", () => {
    if (!quoting) return;
    requestAnimationFrame(() => {
      const selection = getSelection();
      const quote = selection?.toString().trim().slice(0, 1000);
      if (!quote || !selection.rangeCount) return;
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      parent.postMessage(
        {
          type: "quote",
          quote,
          anchor: point(clamp(rect.left / innerWidth), clamp((rect.top + 1) / innerHeight)),
        },
        "*",
      );
    });
  });
  addEventListener("scroll", () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    if (max > 0) parent.postMessage({ type: "scroll", ratio: clamp(scrollY / max) }, "*");
  });
  addEventListener("scroll", schedule, true);
  addEventListener("resize", schedule);
  new ResizeObserver(schedule).observe(document.documentElement);
  parent.postMessage({ type: "ready" }, "*");
})();
