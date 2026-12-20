import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, Copy, Info, Search, X } from "lucide-react";
import type { SearchHit } from "../lib/types";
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

export function Markdown({ content }: { content: string }) {
  const html = useMemo(() => renderMarkdown(content), [content]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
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
