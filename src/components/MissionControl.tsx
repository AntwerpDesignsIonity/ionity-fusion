import { useEffect, useState, type FormEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  CheckCircle2,
  CircleAlert,
  Code2,
  FileArchive,
  FolderOpen,
  GitBranch,
  LayoutGrid,
  MessageSquare,
  Play,
  Rocket,
  Square,
  Trash2,
  Unlock,
  Wrench,
  XCircle,
} from "lucide-react";
import { api } from "../lib/api";
import type { Dashboard, MissionRecord, ToolActivity } from "../lib/types";
import { cls, relativeTime, truncate, workspaceLabel } from "../lib/format";
import { Markdown, Spinner, Toggle, useToast } from "./ui";

export function MissionControl({
  dashboard,
  onAsk,
}: {
  dashboard: Dashboard;
  onAsk: (prompt: string) => void;
}) {
  const toast = useToast();
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [liveText, setLiveText] = useState<Record<string, string>>({});
  const [liveTools, setLiveTools] = useState<Record<string, ToolActivity[]>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<"agent" | "aedi" | "answer">("agent");
  const [useWorktree, setUseWorktree] = useState(false);
  const [spawning, setSpawning] = useState(false);
  const [arcPath, setArcPath] = useState("");
  const [arcFmt, setArcFmt] = useState<"zip" | "rar" | "tar.gz">("zip");
  const [arcBusy, setArcBusy] = useState(false);
  const [arcResult, setArcResult] = useState("");
  const [decPath, setDecPath] = useState("");
  const [decBusy, setDecBusy] = useState(false);
  const [decResult, setDecResult] = useState("");
  const [ocrOut, setOcrOut] = useState("");
  const [shotPath, setShotPath] = useState("");

  const makeArchive = async () => {
    if (!arcPath.trim() || arcBusy) return;
    setArcBusy(true);
    try {
      const res = await api.workspaceArchiveCreate(arcPath.trim(), arcFmt);
      setArcResult(`${res.format.toUpperCase()} created → ${res.path} (${(res.bytes / 1024).toFixed(1)} KB)`);
      toast("success", `Archive ${res.format.toUpperCase()} created.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setArcBusy(false);
    }
  };

  const runDecode = async () => {
    if (!decPath.trim() || decBusy) return;
    setDecBusy(true);
    try {
      const res = await api.workspaceDecodeFile(decPath.trim());
      setDecResult(`[${res.kind}]${res.saved_path ? ` → ${res.saved_path}` : ""}\n${res.output}`);
      toast("success", `Decoded (${res.kind}).`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDecBusy(false);
    }
  };

  const captureScreen = async () => {
    try {
      const s = await api.screen_screenshot();
      setShotPath(s.path);
      const txt = await api.screen_ocr_current().catch(() => "");
      setOcrOut(txt.slice(0, 600));
      toast("success", `Screen captured & OCR read (${s.width}×${s.height}).`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    api.missionList()
      .then((list) => {
        setMissions(list);
        if (list[0]) setSelectedId(list[0].id);
      })
      .catch(() => {});

    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let u1: (() => void) | null = null;
    let u2: (() => void) | null = null;
    listen<MissionRecord>("mission-update", (ev) => {
      const rec = ev.payload;
      setMissions((prev) => {
        const idx = prev.findIndex((m) => m.id === rec.id);
        if (idx === -1) return [rec, ...prev];
        const next = [...prev];
        next[idx] = rec;
        return next;
      });
    }).then((fn) => { u1 = fn; }).catch(() => {});

    listen<{ id: string; kind: string; text?: string; tool?: ToolActivity }>("mission-stream", (ev) => {
      const { id, kind, text, tool } = ev.payload;
      if (kind === "text" && text) {
        setLiveText((prev) => ({ ...prev, [id]: `${prev[id] ? prev[id] + "\n" : ""}${text}` }));
      } else if (kind === "tool" && tool) {
        setLiveTools((prev) => {
          const cur = prev[id] ?? [];
          const idx = cur.findIndex((t) => t.id === tool.id);
          const next = idx === -1 ? [...cur, tool] : cur.map((t, i) => (i === idx ? tool : t));
          return { ...prev, [id]: next };
        });
      }
    }).then((fn) => { u2 = fn; }).catch(() => {});

    return () => {
      if (u1) u1();
      if (u2) u2();
    };
  }, []);

  const spawn = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || spawning) return;
    setSpawning(true);
    try {
      const rec = await api.missionSpawn(title, prompt, mode, useWorktree);
      setMissions((prev) => [rec, ...prev.filter((m) => m.id !== rec.id)]);
      setSelectedId(rec.id);
      setTitle("");
      setPrompt("");
      toast("success", `Mission "${rec.title}" started in background.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSpawning(false);
    }
  };

  const cancel = async (id: string) => {
    await api.missionCancel(id).catch(() => {});
    toast("info", "Mission cancelled.");
  };

  const remove = async (id: string) => {
    const list = await api.missionDelete(id).catch(() => missions);
    setMissions(list);
    if (selectedId === id) setSelectedId(list[0]?.id ?? null);
  };

  const active = missions.find((m) => m.id === selectedId) ?? missions[0] ?? null;
  const runningCount = missions.filter((m) => m.status === "running").length;

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Rocket size={13} /> Mission Control · Parallel Background Agents</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Agent Manager: parallel agents, one canvas</h1>
        </div>
        <div className="row gap-6">
          <span className={cls("badge", runningCount > 0 ? "badge-blue" : "")}>{runningCount} running</span>
          <span className="badge">{missions.length} total</span>
        </div>
      </div>

      <div className="card card-pad mb-16 agent-canvas">
        <div className="row-between mb-8" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="card-title" style={{ margin: 0 }}><span className="head-ico"><LayoutGrid size={13} /></span><span className="glare-head">Agent canvas</span></div>
          <span className="small muted">{missions.length === 0 ? "Live view of background agents. Spawn one below and it appears here." : `${runningCount} running · ${missions.length} agent${missions.length === 1 ? "" : "s"} on canvas · select a card to inspect`}</span>
        </div>
        {missions.length === 0 ? (
          <div className="agent-canvas-empty">
            <div className="agent-lane"><span className="agent-lane-dot idle" /><b>Main AI</b><span>plans &amp; verifies</span></div>
            <span className="agent-lane-link" aria-hidden="true" />
            <div className="agent-lane"><span className="agent-lane-dot idle" /><b>Agent Manager</b><span>parallel background runs</span></div>
            <span className="agent-lane-link" aria-hidden="true" />
            <div className="agent-lane"><span className="agent-lane-dot idle" /><b>Artifacts</b><span>review, diff &amp; approve</span></div>
          </div>
        ) : (
          <div className="agent-canvas-grid">
            {missions.slice(0, 8).map((m) => {
              const lastLine = (liveText[m.id] || m.output || m.prompt || "").replace(/\s+/g, " ").trim();
              const toolsCount = (liveTools[m.id]?.length ?? 0) || m.tools.length;
              const stCls = m.status === "running" ? "running" : m.status === "completed" ? "done" : m.status === "failed" ? "failed" : "idle";
              return (
                <button
                  key={m.id}
                  type="button"
                  className={cls("agent-node", active?.id === m.id && "active", stCls)}
                  onClick={() => setSelectedId(m.id)}
                  title={`${m.title} · ${m.status}${m.branch ? ` · ${m.branch}` : ""}`}
                >
                  <div className="agent-node-head">
                    <span className={cls("agent-lane-dot", stCls)} />
                    <b className="ellipsis grow">{m.title}</b>
                    <span className="badge">{m.mode}</span>
                    {m.status === "running" ? <span className="spinner" style={{ width: 11, height: 11 }} /> : m.status === "completed" ? <CheckCircle2 size={13} color="var(--green)" /> : m.status === "failed" ? <CircleAlert size={13} color="var(--red)" /> : <XCircle size={13} color="var(--muted)" />}
                  </div>
                  <div className="agent-node-prompt">{truncate(lastLine || "Waiting for output...", 140)}</div>
                  <div className="agent-node-foot">
                    <span>{m.status}</span>
                    <span>{toolsCount} tool{toolsCount === 1 ? "" : "s"}</span>
                    {m.branch ? <span className="ellipsis"><GitBranch size={10} /> {m.branch}</span> : <span>{relativeTime(m.created_at)}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <form className="card card-pad mb-16 col gap-10" onSubmit={spawn}>
        <div className="row wrap gap-8">
          <input className="input" style={{ width: 240 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Mission title (optional)" />
          <div className="hub-tabs">
            {(["agent", "aedi", "answer"] as const).map((m) => (
              <button key={m} type="button" className={mode === m ? "active" : ""} onClick={() => setMode(m)}>{m.toUpperCase()}</button>
            ))}
          </div>
          <label className="row gap-6 small" style={{ alignItems: "center", cursor: "pointer" }} title="Creates a separate Git worktree branch so this agent cannot collide with your main working tree">
            <Toggle checked={useWorktree} onChange={setUseWorktree} label="Isolate in Git worktree" />
            <GitBranch size={13} /> Isolate in Git worktree
          </label>
        </div>
        <div className="row gap-8">
          <input
            className="input grow"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={`Dispatch a parallel background agent in ${dashboard.workspace ? workspaceLabel(dashboard.workspace.name) : "downloads"}…`}
          />
          <button type="submit" className="btn btn-primary" disabled={spawning || !prompt.trim()}>
            {spawning ? <Spinner /> : <Play size={14} />} Spawn agent
          </button>
        </div>
      </form>

      <div className="grid-3 mb-16">
        <div className="card card-pad col gap-8">
          <div className="card-title"><span className="head-ico"><FileArchive size={13} /></span><span className="glare-head">ZIP / RAR / TAR.GZ</span></div>
          <div className="row gap-6">
            <input className="input grow mono" placeholder="Folder or file path in workspace…" value={arcPath} onChange={(e) => setArcPath(e.target.value)} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const p = await open({ multiple: false }); if (typeof p === "string") setArcPath(p); }}><FolderOpen size={12} /></button>
          </div>
          <div className="row gap-6">
            <select className="select" value={arcFmt} onChange={(e) => setArcFmt(e.target.value as "zip" | "rar" | "tar.gz")}>
              <option value="zip">.zip</option>
              <option value="rar">.rar (or 7z fallback)</option>
              <option value="tar.gz">.tar.gz</option>
            </select>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void makeArchive()} disabled={arcBusy || !arcPath.trim()}>
              {arcBusy ? <Spinner /> : <Archive size={12} />} Create archive
            </button>
          </div>
          {arcResult ? <div className="small muted mono" style={{ overflowWrap: "anywhere" }}>{arcResult}</div> : null}
        </div>

        <div className="card card-pad col gap-8">
          <div className="card-title"><span className="head-ico"><Code2 size={13} /></span><span className="glare-head">Decode ZIP / Base64 / Hex / GZIP</span></div>
          <div className="row gap-6">
            <input className="input grow mono" placeholder="File to decode / extract…" value={decPath} onChange={(e) => setDecPath(e.target.value)} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const p = await open({ multiple: false }); if (typeof p === "string") setDecPath(p); }}><FolderOpen size={12} /></button>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void runDecode()} disabled={decBusy || !decPath.trim()}>
            {decBusy ? <Spinner /> : <Unlock size={12} />} Decode / Extract
          </button>
          {decResult ? <pre className="preview-pre" style={{ maxHeight: 110 }}>{decResult}</pre> : null}
        </div>

        <div className="card card-pad col gap-8">
          <div className="card-title"><span className="head-ico"><CheckCircle2 size={13} /></span><span className="glare-head">Screen Capture &amp; OCR</span></div>
          <div className="row gap-6">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void captureScreen()}>Capture screen + OCR</button>
          </div>
          {shotPath ? <div className="small mono muted" style={{ overflowWrap: "anywhere" }}>{shotPath}</div> : null}
          {ocrOut ? <pre className="preview-pre" style={{ maxHeight: 90 }}>{ocrOut}</pre> : null}
        </div>
      </div>

      <div className="ws-grid">
        <div className="card card-pad col gap-6">
          <div className="card-title mb-6"><span className="head-ico"><Rocket size={13} /></span><span className="glare-head">Mission Inbox</span></div>
          {missions.length === 0 ? (
            <div className="small muted">No background agents spawned yet. Dispatch multiple tasks above to run them concurrently.</div>
          ) : (
            missions.map((m) => (
              <div
                key={m.id}
                className={cls("tree-row", active?.id === m.id && "selected")}
                style={{ cursor: "pointer", padding: "8px 10px", alignItems: "flex-start" }}
                onClick={() => setSelectedId(m.id)}
              >
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row gap-6" style={{ alignItems: "center" }}>
                    {m.status === "running" ? <span className="spinner" style={{ width: 11, height: 11 }} /> : m.status === "completed" ? <CheckCircle2 size={13} color="var(--green)" /> : m.status === "failed" ? <CircleAlert size={13} color="var(--red)" /> : <XCircle size={13} color="var(--muted)" />}
                    <b className="ellipsis" style={{ fontSize: 12.5 }}>{m.title}</b>
                  </div>
                  <div className="small muted mt-4">
                    {m.mode} · {relativeTime(m.created_at)}{m.branch ? ` · ${m.branch}` : ""}
                  </div>
                </div>
                {m.status === "running" ? (
                  <button type="button" className="icon-btn danger" style={{ width: 24, height: 24 }} title="Cancel mission" onClick={(e) => { e.stopPropagation(); void cancel(m.id); }}><Square size={11} /></button>
                ) : (
                  <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} title="Delete mission" onClick={(e) => { e.stopPropagation(); void remove(m.id); }}><Trash2 size={12} /></button>
                )}
              </div>
            ))
          )}
        </div>

        <div className="card preview-card">
          {!active ? (
            <div className="card-pad small muted">Select a mission from the inbox to watch its live stream and review its output.</div>
          ) : (
            <>
              <div className="preview-head">
                <div className="grow">
                  <div className="card-title"><span className="head-ico"><Rocket size={13} /></span><span className="ellipsis">{active.title}</span></div>
                  <div className="small muted ellipsis">{truncate(active.prompt, 120)}</div>
                </div>
                <div className="row gap-6">
                  {active.status === "running" ? (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void cancel(active.id)}><Square size={12} /> Stop</button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => onAsk(`Continue from background mission "${active.title}":\n\n${truncate(active.output || liveText[active.id] || active.prompt, 2400)}`)}
                  >
                    <MessageSquare size={12} /> Open in Chat
                  </button>
                </div>
              </div>
              <div className="preview-body col gap-10">
                {active.worktree_path ? (
                  <div className="badge badge-blue"><GitBranch size={11} /> Worktree: {active.branch} ({active.worktree_path})</div>
                ) : null}
                {(active.tools.length > 0 || (liveTools[active.id]?.length ?? 0) > 0) ? (
                  <div className="tool-chips">
                    {(active.tools.length ? active.tools : liveTools[active.id] ?? []).map((t) => (
                      <span key={t.id} className="tool-chip" title={t.summary}><Wrench size={11} /> {t.tool}: {truncate(t.summary, 38)}</span>
                    ))}
                  </div>
                ) : null}
                {active.error ? <div className="banner error"><CircleAlert size={14} /> {active.error}</div> : null}
                {active.output || liveText[active.id] ? (
                  <Markdown content={active.output || liveText[active.id] || ""} />
                ) : active.status === "running" ? (
                  <div className="row muted small"><Spinner /> Agent is running in the background… live output streams here as tokens arrive.</div>
                ) : (
                  <div className="small muted">No output recorded.</div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
