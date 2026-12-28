import { useEffect, useRef, useState, useMemo } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Headphones,
  MousePointer2,
  MessageCirclePlus,
  Monitor,
  Smartphone,
  Tablet,
  Maximize,
  Minimize,
} from "lucide-react";
import Markdown from "react-markdown";
import Papa from "papaparse";
import { type Anchor, type Point, type Revision, type Thread, kind, mime, request, size } from "./api.js";
import { FileIcon } from "./common.js";
import anchorScript from "./anchors.js?raw";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export function DownloadButton({ path, filename }: { path: string; filename: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="icon"
      title="Download file"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const link = document.createElement("a");
          link.href = URL.createObjectURL(await (await request(path + "/file")).blob());
          link.download = filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        } catch (e) {
          alert((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Download />
    </button>
  );
}

function Html({ content, frame }: { content: string; frame: React.RefObject<HTMLIFrameElement | null> }) {
  useEffect(() => {
    function send(event: MessageEvent) {
      if (event.data !== "artifacts:ready" || event.source !== frame.current?.contentWindow) return;
      window.removeEventListener("message", send);
      frame.current?.contentWindow?.postMessage(content + "<script>" + anchorScript + "</script>", "*");
    }
    window.addEventListener("message", send);
    frame.current!.src = "/frame";
    return () => window.removeEventListener("message", send);
  }, [content]);
  return (
    <iframe title="Interactive preview" ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer" />
  );
}

function Pdf({ file, page, change }: { file: Blob; page: number; change: (value: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<import("pdfjs-dist").PDFDocumentProxy>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
    import("pdfjs-dist")
      .then(async (pdf) => {
        if (!active) return;
        pdf.GlobalWorkerOptions.workerSrc = worker;
        const data = await file.arrayBuffer();
        if (!active) return;
        task = pdf.getDocument({ data });
        const loaded = await task.promise;
        if (active) setDoc(loaded);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [file]);
  useEffect(() => {
    if (!doc) return;
    let active = true;
    let render: import("pdfjs-dist").RenderTask | undefined;
    doc
      .getPage(page)
      .then((p) => {
        if (!active || !canvas.current) return;
        const bounds = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({ scale: Math.min(1600 / bounds.width, 3200 / bounds.height) });
        const element = canvas.current;
        element.width = viewport.width;
        element.height = viewport.height;
        render = p.render({ canvas: element, viewport });
        return render.promise;
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [doc, page]);
  if (error) return <p className="center">Preview unavailable. Download to open this PDF.</p>;
  return (
    <div className="pdf">
      <div className="row">
        <button title="Previous page" disabled={page <= 1} onClick={() => change(page - 1)}>
          <ArrowLeft />
        </button>
        {page} / {doc?.numPages || "…"}
        <button title="Next page" disabled={!doc || page >= doc.numPages} onClick={() => change(page + 1)}>
          <ArrowRight />
        </button>
      </div>
      <canvas ref={canvas} />
    </div>
  );
}

function Table({ content }: { content: string }) {
  const rows = Papa.parse<string[]>(content, { preview: 1001, skipEmptyLines: true }).data;
  return (
    <div className="scroll">
      <table>
        <tbody>
          {rows.slice(0, 1000).map((row, i) => (
            <tr key={i}>
              {row.slice(0, 100).map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(rows.length > 1000 || rows.some((row) => row.length > 100)) && (
        <p>Showing up to 1,000 rows and 100 columns.</p>
      )}
    </div>
  );
}
export interface Discussion {
  threads: Thread[];
  focused?: Thread;
  choose: (thread: Thread) => void;
  draft: Anchor | null;
  place: (anchor: Anchor) => void;
}

export function Preview({
  path,
  revision,
  discussion,
}: {
  path: string;
  revision: Revision;
  discussion?: Discussion;
}) {
  const { filename } = revision;
  const format = kind(filename);
  const [url, setUrl] = useState("");
  const [pdfFile, setPdfFile] = useState<Blob>();
  const [content, setContent] = useState<string>();
  const [error, setError] = useState("");
  const [pinning, setPinning] = useState(false);
  const [width, setWidth] = useState(0);
  const [full, setFull] = useState(false);
  const [page, setPage] = useState(1);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const text = ["HTML", "Markdown", "Text", "Table"].includes(format);
  const unsupported = format === "File" || (text && revision.size > 5 * 1024 ** 2);
  const canPin = ["Image", "HTML"].includes(format);
  const timed = ["Video", "Audio"].includes(format);
  const focused = discussion?.focused;
  const frame = useRef<HTMLIFrameElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [imageBounds, setImageBounds] = useState<{ x: number; y: number; width: number; height: number }>();
  useEffect(() => {
    const image = img.current;
    if (!image) return;
    function update() {
      if (!image?.naturalWidth) return;
      const scale = Math.min(image.width / image.naturalWidth, image.height / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      setImageBounds({ x: (image.width - width) / 2, y: (image.height - height) / 2, width, height });
    }
    const observer = new ResizeObserver(update);
    observer.observe(image);
    image.addEventListener("load", update);
    update();
    return () => {
      observer.disconnect();
      image.removeEventListener("load", update);
    };
  }, [url]);
  const [ready, setReady] = useState(false);
  const [positions, setPositions] = useState<Point[]>([]);
  const pending = useRef<Point | null>(null);
  const pins = useMemo(() => {
    const visible = (discussion?.threads ?? [])
      .map((thread, index) => ({
        anchor: thread.anchor,
        number: index + 1,
        thread,
      }))
      .filter((p) => p.thread.version === revision.version && p.anchor && "x" in p.anchor);
    const draft = discussion?.draft;
    return draft && "x" in draft
      ? [...visible, { anchor: draft, number: undefined, thread: undefined }]
      : visible;
  }, [discussion?.threads, discussion?.draft, revision.version]);

  function relay(data: object) {
    frame.current?.contentWindow?.postMessage(data, "*");
  }
  useEffect(() => {
    if (!discussion || format !== "HTML") return;
    function receive(event: MessageEvent) {
      if (!event.source || event.source !== frame.current?.contentWindow) return;
      const message = event.data;
      if (message?.type === "ready") setReady(true);
      if (
        message?.type === "layout" &&
        Array.isArray(message.positions) &&
        message.positions.length === pins.length
      ) {
        if (message.positions.every((p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.y)))
          setPositions(message.positions);
      }
      if (message?.type === "point" && pending.current) {
        const point = pending.current;
        pending.current = null;
        const a = message.anchor;
        if (Array.isArray(a?.path) && typeof a.tag === "string") {
          discussion?.place({ ...point, path: a.path, tag: a.tag, dx: a.dx, dy: a.dy });
        }
      }
    }
    window.addEventListener("message", receive);
    if (ready) relay({ type: "track", pins: pins.map((pin) => pin.anchor) });
    return () => window.removeEventListener("message", receive);
  }, [ready, pins, discussion]);
  useEffect(() => {
    if (ready && focused?.anchor && "x" in focused.anchor) relay({ type: "focus", anchor: focused.anchor });
  }, [ready, focused?.id]);
  useEffect(() => {
    if (unsupported) return;
    const controller = new AbortController();
    let link = "";
    request(path + "/file", "GET", undefined, controller.signal)
      .then(async (response) => {
        if (text) {
          setContent(await response.text());
        } else {
          const blob = await response.blob();
          if (format === "PDF") setPdfFile(blob);
          else if (!controller.signal.aborted) {
            link = URL.createObjectURL(blob.slice(0, blob.size, mime(filename)));
            setUrl(link);
          }
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => {
      controller.abort();
      if (link) URL.revokeObjectURL(link);
    };
  }, [path]);

  useEffect(() => {
    const anchor = focused?.anchor;
    if (!anchor || focused.version !== revision.version) return;
    if ("seconds" in anchor && media.current) media.current.currentTime = anchor.seconds;
    if ("page" in anchor) setPage(anchor.page);
    if ("line" in anchor) document.getElementById("line-" + anchor.line)?.scrollIntoView({ block: "center" });
  }, [focused, content, url]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFull(false);
        setPinning(false);
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);

  function display() {
    if (unsupported)
      return (
        <div className="empty">
          <FileIcon name={filename} size={44} />
          <h2>{filename}</h2>
          <p>{size(revision.size)} · Download to open this file</p>
          <DownloadButton path={path} filename={filename} />
        </div>
      );
    if (error) return <p role="alert">{error}</p>;
    if (content === undefined && !url && !pdfFile) return <div className="center">Opening preview…</div>;
    const fail = () =>
      setError("This browser could not play or display the file. Download it to open locally.");
    switch (format) {
      case "HTML":
        return <Html content={content!} frame={frame} />;
      case "Image":
        return <img ref={img} className="image" src={url} alt={filename} onError={fail} />;
      case "Video":
        return <video controls ref={media} src={url} onError={fail} />;
      case "Audio":
        return (
          <div className="empty">
            <Headphones size={52} />
            <h2>{filename}</h2>
            <audio controls ref={media} src={url} onError={fail} />
          </div>
        );
      case "PDF":
        return <Pdf file={pdfFile!} page={page} change={setPage} />;
      case "Markdown":
        return (
          <article className="markdown scroll">
            <Markdown
              components={{
                img: ({ alt }) => <span>{alt}</span>,
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noreferrer">
                    {children}
                  </a>
                ),
              }}
            >
              {content}
            </Markdown>
          </article>
        );
      case "Table":
        return <Table content={content!} />;
      default:
        return (
          <pre className="scroll">
            {content!
              .split("\n")
              .slice(0, 10000)
              .map((line, i) => (
                <div
                  key={i}
                  id={"line-" + (i + 1)}
                  className={
                    focused?.anchor && "line" in focused.anchor && focused.anchor.line === i + 1
                      ? "selected"
                      : ""
                  }
                >
                  <button
                    disabled={!discussion}
                    title="Comment on this line"
                    onClick={() => discussion?.place({ line: i + 1 })}
                  >
                    {i + 1}
                  </button>
                  {line}
                </div>
              ))}
            {content!.split("\n").length > 10000 && "Download to view remaining lines."}
          </pre>
        );
    }
  }

  function pin(anchor: Anchor | null, thread?: Thread, number?: number) {
    if (!anchor || !("x" in anchor) || anchor.y < 0 || anchor.y > 1 || anchor.x < 0 || anchor.x > 1)
      return null;
    return (
      <button
        className={"pin " + (!thread || focused?.id === thread.id ? "active" : "")}
        style={{
          left: `clamp(4px, ${anchor.x * 100}%, 100% - 27px)`,
          top: `clamp(29px, ${anchor.y * 100}%, 100% - 1px)`,
        }}
        key={thread?.id || "new"}
        title={thread?.messages[0].body || "New pin"}
        onClick={() => {
          if (thread) discussion?.choose(thread);
        }}
      >
        {number ?? "+"}
      </button>
    );
  }
  return (
    <main className={"stage " + (full ? "expanded" : "")}>
      <div className="toolbar row spread">
        <div className="row">
          {discussion && canPin && (
            <div className="segmented row">
              <button title="Interact" className={!pinning ? "chosen" : ""} onClick={() => setPinning(false)}>
                <MousePointer2 />
              </button>
              <button
                title="Place a pin"
                className={pinning ? "chosen" : ""}
                onClick={() => setPinning(true)}
              >
                <MessageCirclePlus />
                Pin
              </button>
            </div>
          )}
          {discussion && timed && (
            <button onClick={() => discussion.place({ seconds: media.current?.currentTime || 0 })}>
              <MessageCirclePlus />
              Timestamp
            </button>
          )}
          {discussion && format === "PDF" && (
            <button onClick={() => discussion.place({ page })}>
              <MessageCirclePlus />
              Page {page}
            </button>
          )}
          {!canPin && !timed && format !== "PDF" && (
            <small>{format === "Text" && discussion ? "Select a line number to comment" : format}</small>
          )}
        </div>
        {format === "HTML" && (
          <div className="devices row">
            {(
              [
                [0, Monitor, "Desktop"],
                [768, Tablet, "Tablet"],
                [390, Smartphone, "Phone"],
              ] as const
            ).map(([pixels, Icon, title]) => {
              return (
                <button
                  className={"icon " + (width === pixels ? "chosen" : "")}
                  key={pixels}
                  title={title}
                  onClick={() => setWidth(pixels)}
                >
                  <Icon />
                </button>
              );
            })}
          </div>
        )}
        <div className="row">
          <DownloadButton path={path} filename={filename} />
          <button
            className="icon"
            title={full ? "Exit full screen" : "Full screen"}
            onClick={() => {
              setFull(!full);
              setPinning(false);
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
      <div className={"canvas " + format} style={{ maxWidth: width || "100%" }}>
        {display()}
        {canPin && discussion && (
          <div
            className="annotations"
            style={
              imageBounds && {
                left: imageBounds.x,
                top: imageBounds.y,
                width: imageBounds.width,
                height: imageBounds.height,
              }
            }
          >
            {pinning && (
              <div
                className="target"
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  const point = {
                    x: (e.clientX - box.left) / box.width,
                    y: (e.clientY - box.top) / box.height,
                  };
                  if (ready) {
                    pending.current = point;
                    relay({ type: "pick", ...point });
                  }
                  discussion.place(point);
                  setPinning(false);
                  setFull(false);
                }}
              />
            )}
            {pins.map((p, index) => pin(positions[index] ?? p.anchor, p.thread, p.number))}
          </div>
        )}
      </div>
    </main>
  );
}
