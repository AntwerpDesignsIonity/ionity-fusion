import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, Code2, Copy, Eye, Info, Play, Search, X } from "lucide-react";
import type { SearchHit } from "../lib/types";
import { api } from "../lib/api";
import { cls, renderMarkdown, scoreLabel, truncate } from "../lib/format";

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type ToastKind = "success" | "error" | "info";
interface ToastItem { id: number; kind: ToastKind; message: string }

const ToastContext = createContext<(kind: ToastKind, message: string) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const notify = useCallback((kind: ToastKind, message: string) => {
    const id = ++counter.current;
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), kind === "error" ? 7500 : 4500);
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      {createPortal(
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={cls("toast", t.kind)} role="status">
              {t.kind === "success" ? <Check size={16} /> : t.kind === "error" ? <CircleAlert size={16} /> : <Info size={16} />}
              <span>{t.message}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Small primitives
// ---------------------------------------------------------------------------

export function Spinner({ large, className }: { large?: boolean; className?: string }) {
  return <span className={cls("spinner", large && "lg", className)} aria-label="Loading" />;
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={cls("toggle", checked && "on")}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="es-icon">{icon}</div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action ? <div className="mt-16">{action}</div> : null}
    </div>
  );
}

function splitFencedCode(md: string): Array<{ type: "md" | "code"; lang?: string; text: string }> {
  const out: Array<{ type: "md" | "code"; lang?: string; text: string }> = [];
  const re = /```([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    if (m.index > last) out.push({ type: "md", text: md.slice(last, m.index) });
    out.push({ type: "code", lang: (m[1] || "").toLowerCase(), text: m[2] });
    last = re.lastIndex;
  }
  if (last < md.length) out.push({ type: "md", text: md.slice(last) });
  return out;
}

function buildPreviewDoc(code: string): string {
  const low = code.toLowerCase();
  if (low.includes("<!doctype") || low.includes("<html")) return code;
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;min-height:100%;}body{padding:14px;background:#071127;color:#e2e8f0;font-family:Inter,system-ui,sans-serif;}</style></head><body>${code}</body></html>`;
}

function InlineCodeBlock({ lang, code }: { lang: string; code: string }) {
  const previewable = /^(html|htm|svg)$/i.test(lang) || /<!doctype html|<html[\s>]|<body[\s>]|<svg[\s>]|<canvas[\s>]/i.test(code);
  const [view, setView] = useState<"code" | "preview">(previewable && code.length > 80 ? "preview" : "code");
  const [copied, setCopied] = useState(false);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverErr, setServerErr] = useState("");
  const doc = useMemo(() => buildPreviewDoc(code), [code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1300);
    } catch { /* ignore */ }
  };

  const runOnBackend = async () => {
    if (serverBusy) return;
    setServerBusy(true);
    setServerErr("");
    try {
      const info = await api.previewHtmlInline(doc, `Chat snippet · ${lang || "html"}`);
      setServerUrl(info.url);
      setView("preview");
    } catch (err) {
      setServerErr(err instanceof Error ? err.message : String(err));
    } finally {
      setServerBusy(false);
    }
  };

  return (
    <div className="chat-code-block">
      <div className="ccb-head">
        <span className="ccb-lang">{lang || "code"}</span>
        <span className="grow" />
        {previewable ? (
          <>
            <button type="button" className={cls("ccb-btn", view === "preview" && "active")} onClick={() => setView("preview")}><Eye size={12} /> Preview</button>
            <button type="button" className={cls("ccb-btn", view === "code" && "active")} onClick={() => setView("code")}><Code2 size={12} /> Code</button>
            <button type="button" className="ccb-btn" disabled={serverBusy} onClick={() => void runOnBackend()} title="Run this HTML on Fusion's local backend preview server (isolated sandbox)">
              {serverBusy ? <span className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5 }} /> : <Play size={12} />} Run live
            </button>
          </>
        ) : null}
        <button type="button" className="ccb-btn" onClick={() => void copy()}>{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}</button>
      </div>
      {serverErr ? <div className="banner error" style={{ margin: "6px 8px", fontSize: 11.5 }}>{serverErr}</div> : null}
      {view === "preview" && previewable ? (
        <div className="ccb-preview">
          {serverUrl ? (
            <iframe
              key={serverUrl}
              className="ccb-frame"
              title="Live HTML preview (backend)"
              src={serverUrl}
              sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
            />
          ) : (
            <iframe
              key={doc.length}
              className="ccb-frame"
              title="Isolated HTML preview"
              sandbox="allow-scripts allow-modals allow-forms allow-popups"
              srcDoc={doc}
            />
          )}
        </div>
      ) : (
        <pre className="ccb-pre"><code>{code}</code></pre>
      )}
    </div>
  );
}

export function Markdown({ content }: { content: string }) {
  const parts = useMemo(() => splitFencedCode(content), [content]);
  const hasFence = parts.some((p) => p.type === "code");
  if (!hasFence) {
    const html = renderMarkdown(content);
    return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
  }
  return (
    <div className="md md-rich">
      {parts.map((part, idx) => part.type === "code" ? (
        <InlineCodeBlock key={idx} lang={part.lang ?? ""} code={part.text} />
      ) : (
        <div key={idx} className="md-segment" dangerouslySetInnerHTML={{ __html: renderMarkdown(part.text) }} />
      ))}
    </div>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn"
      title={copied ? "Copied" : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        } catch {
          /* clipboard may be unavailable; ignore */
        }
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({
  title,
  subtitle,
  icon,
  size = "md",
  onClose,
  children,
  footer,
  flush,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cls("modal", size)} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          {icon ? <div className="mh-icon">{icon}</div> : null}
          <div className="grow">
            <div className="mh-title">{title}</div>
            {subtitle ? <div className="mh-sub">{subtitle}</div> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </div>
        <div className={cls("modal-body", flush && "flush")}>{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Search results (retrieval output)
// ---------------------------------------------------------------------------

export function SearchResults({
  hits,
  loading,
  query,
  emptyText = "No matching memories, files or notes were found.",
  compact,
}: {
  hits: SearchHit[];
  loading?: boolean;
  query: string;
  emptyText?: string;
  compact?: boolean;
}) {
  if (loading) {
    return (
      <div className="row muted small" style={{ padding: "10px 0" }}>
        <Spinner /> Retrieving context for “{truncate(query, 48)}”…
      </div>
    );
  }
  if (!hits.length) {
    return (
      <div className="hit-empty small muted row" style={{ padding: "8px 0" }}>
        <Search size={14} /> {emptyText}
      </div>
    );
  }
  return (
    <div>
      {hits.map((hit) => (
        <div className="hit-row" key={`${hit.kind}-${hit.id}`}>
          <div className="hit-head">
            <span className={cls("badge", hit.kind === "memory" ? "badge-violet" : "badge-blue")}>{hit.kind === "memory" ? "Memory" : "File"}</span>
            <span className="hit-title">{hit.title}</span>
            <span className="hit-score" title="Hybrid relevance score">{scoreLabel(hit.score)}</span>
          </div>
          <div className="hit-loc">{hit.location}</div>
          {!compact ? <div className="hit-snippet">{hit.snippet}</div> : null}
        </div>
      ))}
    </div>
  );
}
