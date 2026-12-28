import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  X,
  FileCode2,
  FileImage,
  FileVideo,
  FileAudio,
  File,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import { kind } from "./api.js";

export function Brand() {
  return (
    <a className="brand" href="/">
      <img src="/mark.svg" alt="" width="30" />
      Artifacts
    </a>
  );
}
export function FileIcon({ name, size = 19 }: { name: string; size?: number }) {
  const Type = {
    HTML: FileCode2,
    Image: FileImage,
    Video: FileVideo,
    Audio: FileAudio,
    Table: FileSpreadsheet,
    Text: FileCode2,
    Markdown: FileText,
    PDF: FileText,
    File,
  }[kind(name)];
  return <Type size={size} />;
}
export function Avatar({ name }: { name: string }) {
  const hue = [...name].reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <span className="avatar" style={{ background: `hsl(${hue} 76% 91%)`, color: `hsl(${hue} 60% 29%)` }}>
      {initials}
    </span>
  );
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <section className="dialog-body">
        <div className="row spread">
          <h2>{title}</h2>
          <button className="icon" title="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="row copy">
      <input ref={field} readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        onClick={async () => {
          field.current?.select();
          try {
            await navigator.clipboard.writeText(value);
          } catch {
            if (!document.execCommand("copy")) return;
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        }}
      >
        {copied ? (
          <>
            <Check />
            Copied
          </>
        ) : (
          <>
            <Copy />
            Copy
          </>
        )}
      </button>
    </div>
  );
}

export function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, error: error && <p role="alert">{error}</p> };
}
