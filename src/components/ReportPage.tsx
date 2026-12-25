import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Camera,
  Download,
  ExternalLink,
  FileText,
  Globe,
  MousePointer2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { api } from "../lib/api";
import type { ChatReport } from "../lib/types";
import { cls, relativeTime } from "../lib/format";
import { Spinner, useToast } from "./ui";

export function ReportPage() {
  const toast = useToast();
  const [sessions, setSessions] = useState<Array<{ id: string; title: string; updated_at: string }>>([]);
  const [sessionId, setSessionId] = useState<string>("");
  const [report, setReport] = useState<ChatReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [shotBusy, setShotBusy] = useState(false);
  const [lastShot, setLastShot] = useState<{ path: string; width: number; height: number } | null>(null);
  const [ocrText, setOcrText] = useState("");
  const [navBusy, setNavBusy] = useState(false);

  const loadReport = useCallback(async (id: string) => {
    if (!id) { setReport(null); setLoading(false); return; }
    setLoading(true);
    try {
      setReport(await api.chatReportGet(id));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    api.listChats()
      .then((list) => {
        setSessions(list.map((c) => ({ id: c.id, title: c.title, updated_at: c.updated_at })));
        if (list.length > 0) {
          const first = list[0].id;
          setSessionId(first);
          void loadReport(first);
        } else {
          setLoading(false);
        }
      })
      .catch(() => setLoading(false));
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let u: (() => void) | null = null;
    listen("chat-stream", () => { if (sessionId) void loadReport(sessionId); }).then((fn) => { u = fn; }).catch(() => {});
    return () => { if (u) u(); };
  }, [loadReport, sessionId]);

  const saveReport = async () => {
    if (!sessionId) return;
    try {
      const saved = await api.chatReportSaveFile(sessionId);
      toast("success", `Report saved → ${saved}`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const takeShot = async () => {
    setShotBusy(true);
    try {
      const res = await api.screen_screenshot();
      setLastShot(res);
      toast("success", `Screenshot saved (${res.width}×${res.height})`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setShotBusy(false);
    }
  };

  const runMouseNav = async (x: number, y: number, click: boolean) => {
    setNavBusy(true);
    try {
      const out = await api.screenNavigate(x, y, click);
      if (out.includes("screen OCR:")) setOcrText(out.split("screen OCR:").slice(1).join("screen OCR:").trim());
      toast("success", out.slice(0, 120));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setNavBusy(false);
    }
  };

  const cost = report?.aed_cost ?? 0;

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><FileText size={13} /> Chat Reality, Audit &amp; Index Telemetry</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Report, OCR &amp; Screen Control</h1>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none" }}>
          <select
            className="select"
            style={{ width: 220 }}
            value={sessionId}
            onChange={(e) => { setSessionId(e.target.value); void loadReport(e.target.value); }}
          >
            {sessions.map((s) => <option key={s.id} value={s.id}>{s.title || "Untitled chat"}</option>)}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => sessionId && void loadReport(sessionId)} disabled={loading}>
            {loading ? <span className="spinner" /> : <RefreshCw size={13} />} Refresh
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveReport()} disabled={!sessionId}>
            <Download size={13} /> Save Report MD
          </button>
        </div>
      </div>

      <div className="fusion-relations mb-16">
        <div className="card relation-node rn-blue" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><Wallet size={13} /></span><span className="rn-label">Policy 986 AED</span></div>
          <div className="rn-value">{cost.toFixed(2)} <span className="rn-unit">AED</span></div>
          <div className="rn-meta">Active session usage · audited</div>
        </div>
        <div className="card relation-node rn-violet" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><Share2 size={13} /></span><span className="rn-label">Shared in Chat</span></div>
          <div className="rn-value">{report?.shared_items.length ?? 0} <span className="rn-unit">items</span></div>
          <div className="rn-meta">{report?.message_count ?? 0} messages total</div>
        </div>
        <div className="card relation-node rn-cyan" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><Globe size={13} /></span><span className="rn-label">Web &amp; Files Touched</span></div>
          <div className="rn-value">{(report?.web_urls.length ?? 0) + (report?.file_links.length ?? 0)} <span className="rn-unit">refs</span></div>
          <div className="rn-meta">{report?.web_urls.length ?? 0} URLs · {report?.file_links.length ?? 0} files</div>
        </div>
        <div className="card relation-node rn-emerald" style={{ cursor: "default" }}>
          <div className="rn-top"><span className="head-ico"><ShieldCheck size={13} /></span><span className="rn-label">ML Redaction</span></div>
          <div className="rn-value">{report?.stripped_for_ml.length ?? 0} <span className="rn-unit">rules hit</span></div>
          <div className="rn-meta">{report?.enhanced_items.length ?? 0} enriched metadata tags</div>
        </div>
      </div>

      {loading && !report ? (
        <div className="card card-pad row muted"><Spinner /> Building chat integrity report…</div>
      ) : !report ? (
        <div className="card card-pad small muted">No conversations yet. Start a chat to populate live links, web touchpoints, redaction and enrichment telemetry.</div>
      ) : (
        <div className="col gap-12">
          <div className="grid-2">
            <div className="card card-pad col gap-8">
              <div className="card-title"><span className="head-ico"><Globe size={13} /></span><span className="glare-head">Live File Links ({report.file_links.length})</span></div>
              {report.file_links.length === 0 ? <div className="small muted">No file links detected in this conversation yet.</div> : (
                <div className="col gap-4">
                  {report.file_links.slice(0, 16).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className="tree-row"
                      title={`Open ${f}`}
                      onClick={async () => {
                        try {
                          const info = await api.workspaceLinkInfo(f);
                          await api.openExternal(info.file_url).catch(() => {});
                          toast("info", info.relative_path);
                        } catch {
                          await api.openExternal(`https://duckduckgo.com/?q=${encodeURIComponent(f)}`).catch(() => {});
                        }
                      }}
                    >
                      <FileText size={13} />
                      <span className="tr-name mono" style={{ fontSize: 11.5 }}>{f}</span>
                      <ExternalLink size={12} style={{ marginLeft: "auto", opacity: 0.6 }} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="card card-pad col gap-8">
              <div className="card-title"><span className="head-ico"><Globe size={13} /></span><span className="glare-head">Web Content Touched ({report.web_urls.length})</span></div>
              {report.web_urls.length === 0 ? <div className="small muted">No URLs referenced in this chat.</div> : (
                <div className="col gap-4">
                  {report.web_urls.slice(0, 16).map((u) => (
                    <button
                      key={u}
                      type="button"
                      className="tree-row"
                      title={u}
                      onClick={() => api.openExternal(u).catch(() => {})}
                    >
                      <Globe size={13} />
                      <span className="tr-name ellipsis mono" style={{ fontSize: 11.5 }}>{u}</span>
                      <ExternalLink size={12} style={{ marginLeft: "auto", opacity: 0.6 }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid-3">
            <div className="card card-pad">
              <div className="card-title mb-8"><span className="head-ico"><Share2 size={13} /></span><span className="glare-head">What was shared</span></div>
              {report.shared_items.length === 0 ? <div className="small muted">No attachments shared.</div> : report.shared_items.map((s) => <div key={s} className="small mono" style={{ marginBottom: 4 }}>{s}</div>)}
              <div className="card-sub mt-8">{report.user_messages} user · {report.assistant_messages} assistant messages</div>
            </div>
            <div className="card card-pad">
              <div className="card-title mb-8"><span className="head-ico"><ShieldCheck size={13} /></span><span className="glare-head">Stripped for ML</span></div>
              {report.stripped_for_ml.length === 0 ? <div className="small muted">No emails, tokens or phones detected to redact.</div> : report.stripped_for_ml.map((s) => <div key={s} className="badge badge-green" style={{ marginRight: 5, marginBottom: 4 }}>{s}</div>)}
            </div>
            <div className="card card-pad">
              <div className="card-title mb-8"><span className="head-ico"><Sparkles size={13} /></span><span className="glare-head">What was enhanced</span></div>
              {report.enhanced_items.length === 0 ? <div className="small muted">No enrichment tags yet.</div> : (
                <div className="col gap-4" style={{ maxHeight: 150, overflow: "auto" }}>
                  {report.enhanced_items.slice(0, 8).map((s) => <div key={s} className="small muted mono">{s}</div>)}
                </div>
              )}
            </div>
          </div>

          <div className="card card-pad col gap-10">
            <div className="row-between">
              <div className="card-title"><span className="head-ico"><Camera size={13} /></span><span className="glare-head">Screen Capture, OCR &amp; Mouse Navigator</span></div>
              <div className="row gap-6">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void takeShot()} disabled={shotBusy}>
                  {shotBusy ? <Spinner /> : <Camera size={13} />} Take screenshot
                </button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => void runMouseNav(640, 360, false)} disabled={navBusy} title="Move cursor to center and run Windows OCR readout">
                  <MousePointer2 size={13} /> Test mouse navigate + OCR
                </button>
              </div>
            </div>
            {lastShot ? (
              <div className="small muted mono">Saved: {lastShot.path} ({lastShot.width}×{lastShot.height})</div>
            ) : null}
            {ocrText ? (
              <pre className="preview-pre" style={{ maxHeight: 160 }}>{ocrText}</pre>
            ) : (
              <div className="small muted">OCR reads screen text after navigation to confirm landmarks; buttons can target coordinates with click=true.</div>
            )}
          </div>

          <div className="card card-pad col gap-8">
            <div className="card-title"><span className="head-ico"><FileText size={13} /></span><span className="glare-head">Audit Event Log ({report.events.length})</span></div>
            {report.events.length === 0 ? <div className="small muted">No activity recorded since this chat started.</div> : report.events.slice(0, 14).map((e, i) => (
              <div key={i} className="row-between" style={{ fontSize: 12, padding: "5px 0", borderBottom: "1px solid color-mix(in srgb, var(--line) 45%, transparent)" }}>
                <span><span className={cls("badge", "badge-blue")} style={{ marginRight: 6 }}>{e.kind}</span>{e.detail}</span>
                <span className="small muted">{relativeTime(e.timestamp)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
