import { useEffect, useState, type FormEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  CircleAlert,
  GitBranch,
  MessageSquare,
  Play,
  Rocket,
  Square,
  Trash2,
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
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Run multiple agents in parallel</h1>
        </div>
        <div className="row gap-6">
          <span className={cls("badge", runningCount > 0 ? "badge-blue" : "")}>{runningCount} running</span>
          <span className="badge">{missions.length} total</span>
        </div>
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
