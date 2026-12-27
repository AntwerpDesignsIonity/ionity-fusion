import DOMPurify from "dompurify";
import { marked } from "marked";

export function cls(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatShortDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

export function formatTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

export function relativeTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diff = Date.now() - date.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  let text: string;
  if (abs < 45_000) text = "just now";
  else if (abs < hour) text = `${Math.round(abs / minute)} min`;
  else if (abs < day) text = `${Math.round(abs / hour)} h`;
  else if (abs < 7 * day) text = `${Math.round(abs / day)} d`;
  else return formatShortDate(value);
  if (text === "just now") return text;
  return future ? `in ${text}` : `${text} ago`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Clean display label for a workspace folder (strips leading dot such as ".Ionity Fusion" -> "Ionity Fusion"). */
export function workspaceLabel(name?: string | null): string {
  const s = (name ?? "").trim();
  if (!s) return "";
  if (s.startsWith(".") && !s.startsWith("..") && s !== ".ionity.ai") return s.slice(1).trim() || s;
  return s;
}

export function parseList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((item) => item.trim().replace(/^#/, ""))
    .filter(Boolean);
}

export function basename(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

export function parentName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts.length > 1 ? parts[parts.length - 2] : "";
}

export function renderMarkdown(markdown: string): string {
  try {
    const raw = marked.parse(markdown, { async: false, gfm: true, breaks: true }) as string;
    // Wrap GFM tables so wide sheets scroll cleanly inside chat replies instead of breaking layout.
    const html = raw.replace(/<table>/g, '<div class="md-table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["style", "script", "iframe", "form", "input", "button", "textarea", "select", "object", "embed"],
      FORBID_ATTR: ["style", "onerror", "onclick", "onload"],
    });
  } catch {
    return DOMPurify.sanitize(markdown.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  }
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

export function scoreLabel(score: number): string {
  return `${Math.round(score * 100)}%`;
}

export function isImageLikePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(path);
}
