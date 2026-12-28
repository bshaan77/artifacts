// Runs inside the sandbox. Only geometry crosses the frame boundary.
(() => {
  const clamp = (n) => Math.max(0, Math.min(1, n));
  let pins = [];
  let pending = false;
  function point(x, y) {
    const target = document.elementFromPoint(x * innerWidth, y * innerHeight);
    if (!target || target === document.documentElement) return { x, y };
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x, y };
    const path = [];
    for (let element = target; element && element !== document.body; element = element.parentElement) {
      if (!element.parentElement || path.length >= 32) return { x, y };
      const index = Array.prototype.indexOf.call(element.parentElement.children, element);
      path.unshift(index);
    }
    return {
      x,
      y,
      path,
      tag: target.localName.slice(0, 64),
      dx: clamp((x * innerWidth - rect.left) / rect.width),
      dy: clamp((y * innerHeight - rect.top) / rect.height),
    };
  }
  function locate(pin) {
    if (!pin.path) return null;
    const element = pin.path.reduce((node, index) => node?.children[index], document.body);
    return element?.localName === pin.tag ? element : null;
  }
  function project() {
    pending = false;
    const positions = pins.map((pin) => {
      const target = locate(pin);
      if (!target) return { x: pin.x, y: pin.y };
      const rect = target.getBoundingClientRect();
      return {
        x: (rect.left + pin.dx * rect.width) / innerWidth,
        y: (rect.top + pin.dy * rect.height) / innerHeight,
      };
    });
    parent.postMessage({ type: "layout", positions }, "*");
  }
  function schedule() {
    if (pending || !pins.length) return;
    pending = true;
    requestAnimationFrame(project);
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (data.type === "pick") parent.postMessage({ type: "point", anchor: point(data.x, data.y) }, "*");
    if (data.type === "track") {
      pins = data.pins;
      schedule();
    }
    if (data.type === "focus") locate(data.anchor)?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  addEventListener("scroll", schedule, true);
  addEventListener("resize", schedule);
  new ResizeObserver(schedule).observe(document.documentElement);
  parent.postMessage({ type: "ready" }, "*");
})();
