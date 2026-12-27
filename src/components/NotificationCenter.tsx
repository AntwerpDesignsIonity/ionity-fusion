import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, CheckCircle2, CircleAlert, Download, Info, Loader2, RefreshCw, ShieldAlert, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import type { UpdateInfo } from "../lib/types";
import { cls, relativeTime } from "../lib/format";

export type AiStatus = "idle" | "working" | "waiting" | "attention";
type NoticeKind = "ai" | "system" | "update" | "error" | "message";

interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  detail?: string;
  at: number;
  read: boolean;
}

interface StatusDetail {
  status?: AiStatus;
  label?: string;
  title?: string;
  detail?: string;
  addNotice?: boolean;
  notify?: boolean;
  kind?: NoticeKind;
  id?: string;
}

const STATUS_COPY: Record<AiStatus, string> = {
  idle: "Idle",
  working: "Working",
  waiting: "Waiting for AI",
  attention: "Needs attention",
};

function windowAway(): boolean {
  return typeof document !== "undefined" && (document.hidden || !document.hasFocus());
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function noticeIcon(kind: NoticeKind) {
  switch (kind) {
    case "error": return <ShieldAlert size={15} />;
    case "update": return <Download size={15} />;
    case "message": return <Sparkles size={15} />;
    case "ai": return <Loader2 size={15} className="notif-spin" />;
    default: return <Info size={15} />;
  }
}

export function NotificationCenter({ appVersion }: { appVersion?: string }) {
  const [status, setStatus] = useState<AiStatus>("idle");
  const [statusLabel, setStatusLabel] = useState("Idle");
  const [open, setOpen] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [updateBusy, setUpdateBusy] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [savingToken, setSavingToken] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<AiStatus>("idle");
  const waitTimerRef = useRef<number | null>(null);
  const checkingRef = useRef(false);

  const pushNotice = useCallback((n: { id?: string; kind?: NoticeKind; title: string; detail?: string }) => {
    const id = n.id ?? `n-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setNotices((prev) => {
      if (prev.some((p) => p.id === id)) return prev;
      const next: Notice = { id, kind: n.kind ?? "system", title: n.title, detail: n.detail, at: Date.now(), read: false };
      return [next, ...prev].slice(0, 60);
    });
  }, []);

  const toastDesktop = useCallback(async (title: string, body: string) => {
    try {
      await api.notifyDesktop(title, body);
    } catch {
      /* Windows notification helper is best-effort */
    }
  }, []);

  const checkUpdates = useCallback(async (manual = false) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    if (manual) setUpdateError("");
    try {
      const info = await api.checkForUpdates(manual);
      setUpdate(info);
      setUpdateError("");
      if (info.update_available) {
        pushNotice({
          id: `update-${info.latest_version}`,
          kind: "update",
          title: `Update v${info.latest_version} available`,
          detail: `You are on v${info.current_version}. Source: ${info.source === "private" ? "private GitHub" : "public GitHub mirror"} (${info.repo}).${info.notes ? ` ${info.notes.split("\n")[0].slice(0, 160)}` : ""}`,
        });
        if (manual || windowAway()) {
          void toastDesktop("Ionity Fusion update available", `v${info.latest_version} is ready — open Fusion's notification bell to download and install.`);
        }
      } else if (manual) {
        pushNotice({
          kind: "system",
          title: "Ionity Fusion is up to date",
          detail: `v${info.current_version} is current. Latest release: v${info.latest_version} (${info.repo}).`,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setUpdateError(message);
      if (manual) pushNotice({ kind: "error", title: "Update check failed", detail: message });
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [pushNotice, toastDesktop]);

  const downloadAndInstall = async () => {
    if (!update?.asset_url || !update.asset_name || downloading) return;
    setDownloading(true);
    setUpdateError("");
    setUpdateBusy("Downloading from GitHub…");
    try {
      const path = await api.downloadUpdate(update.asset_url, update.asset_name);
      setUpdateBusy("Download finished — launching installer…");
      const message = await api.installUpdate(path);
      setUpdateBusy(message);
      pushNotice({ kind: "system", title: "Update installer launched", detail: message });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setUpdateBusy("");
      setUpdateError(message);
      pushNotice({ kind: "error", title: "Update download failed", detail: message });
    } finally {
      setDownloading(false);
    }
  };

  const saveUpdateToken = async () => {
    const clean = tokenInput.trim();
    if (!clean || savingToken) return;
    setSavingToken(true);
    try {
      await api.setUpdateToken(clean);
      setTokenInput("");
      pushNotice({ kind: "system", title: "GitHub update token saved", detail: "Fusion will now check the private Ionity repository first for updates." });
      await checkUpdates(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setUpdateError(message);
    } finally {
      setSavingToken(false);
    }
  };

  // AI status events emitted by Chat (waiting -> working -> idle / attention).
  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = ((event as CustomEvent<StatusDetail>).detail || {}) as StatusDetail;
      if (detail.status) {
        const next = detail.status;
        statusRef.current = next;
        setStatus(next);
        setStatusLabel(detail.label || STATUS_COPY[next]);
        if (waitTimerRef.current) {
          window.clearTimeout(waitTimerRef.current);
          waitTimerRef.current = null;
        }
        if (next === "waiting") {
          const waitDetail = detail.detail || "Waiting for the AI response.";
          waitTimerRef.current = window.setTimeout(() => {
            waitTimerRef.current = null;
            if (statusRef.current !== "waiting") return;
            pushNotice({ kind: "ai", title: "AEDi is waiting for a response", detail: waitDetail });
            if (windowAway()) void toastDesktop("Ionity Fusion — waiting for AI", waitDetail);
          }, 3500);
        }
      }
      if (detail.title && detail.addNotice) {
        pushNotice({
          id: detail.id,
          kind: detail.kind ?? (detail.status === "attention" ? "error" : "message"),
          title: detail.title,
          detail: detail.detail,
        });
      }
      if (detail.notify && detail.title) {
        if (detail.status === "attention" || windowAway()) {
          void toastDesktop(detail.title, detail.detail || STATUS_COPY[statusRef.current]);
        }
      }
    };
    window.addEventListener("fusion:ai-status", onStatus);
    return () => {
      window.removeEventListener("fusion:ai-status", onStatus);
      if (waitTimerRef.current) window.clearTimeout(waitTimerRef.current);
    };
  }, [pushNotice, toastDesktop]);

  // Automatic update check on unlock, then every 6 hours.
  useEffect(() => {
    const first = window.setTimeout(() => { void checkUpdates(false); }, 2800);
    const timer = window.setInterval(() => { void checkUpdates(false); }, 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [checkUpdates]);

  // Close on outside click / Escape, and mark notices read when the panel opens.
  useEffect(() => {
    if (!open) return;
    setNotices((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
    const onDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const unread = useMemo(() => notices.filter((n) => !n.read).length, [notices]);
  const title = `Notifications — AI ${statusLabel.toLowerCase()}${update?.update_available ? ` · Update v${update.latest_version} available` : ""}`;

  return (
    <div className="notif-center" ref={rootRef}>
      <button
        type="button"
        className={cls("win-btn notif-bell", `status-${status}`, open && "active")}
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications and updates"
        aria-expanded={open}
        title={title}
      >
        <Bell size={16} />
        <span className="notif-dot" aria-hidden="true" />
        {unread > 0 ? <span className="notif-badge">{unread > 9 ? "9+" : unread}</span> : null}
      </button>

      {open ? (
        <div className="notif-panel" role="dialog" aria-label="Notifications and updates">
          <div className="notif-head">
            <div className="notif-head-title">
              <b>Notifications</b>
              <span className={`notif-status-pill status-${status}`}><i /> {statusLabel}</span>
            </div>
            <div className="notif-head-actions">
              <button type="button" className="icon-btn" onClick={() => void checkUpdates(true)} disabled={checking} title="Check GitHub for updates now" aria-label="Check for updates">
                {checking ? <Loader2 size={14} className="notif-spin" /> : <RefreshCw size={14} />}
              </button>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close notifications" title="Close"><X size={15} /></button>
            </div>
          </div>

          <div className={`notif-live status-${status}`}>
            <span className="notif-live-dot" aria-hidden="true" />
            <div>
              <b>{status === "idle" ? "Idle — ready when you are" : status === "working" ? "AEDi is working" : status === "waiting" ? "Waiting for AI response" : "Needs your attention"}</b>
              <small>
                {status === "idle" ? "No AI request is running." : status === "working" ? "AEDi is reading, thinking or using tools." : status === "waiting" ? "The request is pending — you will be notified if it takes a while." : "An AI request failed or needs permission."}
              </small>
            </div>
          </div>

          <div className="notif-update">
            <div className="notif-update-head">
              <span className="notif-update-ico"><Download size={14} /></span>
              <div className="grow">
                <b>{update?.update_available ? `Update v${update.latest_version} available` : "Fusion updates"}</b>
                <small>
                  {update
                    ? update.update_available
                      ? `v${update.current_version} → v${update.latest_version} · ${update.source === "private" ? "private GitHub" : "public GitHub mirror"} · ${update.repo}`
                      : `Up to date · v${update.current_version} · ${update.repo}`
                    : "Auto-checks AntwerpDesignsIonity/ionity-fusion-private, then the public GitHub mirror"}
                </small>
              </div>
              {update?.source === "private" ? <span className="badge badge-green" title="Checked against the private Ionity GitHub repository">Private</span> : update ? <span className="badge" title="Set a GitHub read token to check the private repo first">Mirror</span> : null}
            </div>
            {update?.update_available ? (
              <>
                {update.notes ? <div className="notif-update-notes">{update.notes}</div> : null}
                {updateBusy ? <div className="notif-update-busy"><Loader2 size={12} className={downloading ? "notif-spin" : ""} /> {updateBusy}</div> : null}
                <div className="notif-update-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void downloadAndInstall()} disabled={downloading || !update.asset_url}>
                    {downloading ? <Loader2 size={13} className="notif-spin" /> : <Download size={13} />}
                    {downloading ? "Downloading…" : `Download & install${update.asset_size ? ` (${formatBytes(update.asset_size)})` : ""}`}
                  </button>
                  {update.release_url ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void api.openExternal(update.release_url).catch(() => {})}>Release notes</button>
                  ) : null}
                </div>
              </>
            ) : null}
            {update && !update.token_configured ? (
              <div className="notif-token-row">
                <input
                  type="password"
                  className="input"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="GitHub read token for the private repo (optional)"
                  aria-label="GitHub update token"
                  autoComplete="off"
                />
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void saveUpdateToken()} disabled={!tokenInput.trim() || savingToken}>
                  {savingToken ? <Loader2 size={12} className="notif-spin" /> : null} Save
                </button>
              </div>
            ) : null}
            {updateError ? <div className="notif-update-error"><CircleAlert size={13} /> <span>{updateError}</span></div> : null}
            <div className="notif-update-foot">
              <span>Checks automatically on launch and every 6 hours.</span>
              <button type="button" className="notif-link" onClick={() => void checkUpdates(true)} disabled={checking}>
                {checking ? "Checking…" : "Check now"}
              </button>
            </div>
          </div>

          <div className="notif-list">
            {notices.length === 0 ? (
              <div className="notif-empty"><CheckCircle2 size={16} /> <span>No notifications yet. AI updates, system messages and update news appear here.</span></div>
            ) : (
              notices.map((n) => (
                <div key={n.id} className={`notif-item kind-${n.kind}${n.read ? "" : " unread"}`}>
                  <span className="notif-item-ico">{noticeIcon(n.kind)}</span>
                  <div className="grow">
                    <b>{n.title}</b>
                    {n.detail ? <p>{n.detail}</p> : null}
                    <small>{relativeTime(new Date(n.at).toISOString())}</small>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="notif-foot">
            <span>Ionity Fusion v{appVersion || update?.current_version || "1.0.0"}</span>
            <button type="button" className="notif-link" onClick={() => setNotices([])} disabled={notices.length === 0}>Clear all</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
