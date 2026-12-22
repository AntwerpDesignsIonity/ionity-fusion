import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import {
  ArrowRightLeft,
  Bot,
  BrainCircuit,
  CalendarClock,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Code2,
  Cpu,
  FileText,
  FolderOpen,
  FolderPlus,
  GraduationCap,
  HardDrive,
  KeyRound,
  Network,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Workflow,
} from "lucide-react";
import { api } from "../lib/api";
import type { AiHubView, AediRun, AediState, Bootstrap, ChatTask, Dashboard, EnvScanResult, MlFolderReport, MlInsights, MlStatus, PathGrant, SubAgent, SubAgentInput, TreeEntry } from "../lib/types";
import { cls, formatDuration, relativeTime, truncate } from "../lib/format";
import { EmptyState, Markdown, Modal, Spinner, Toggle, useToast } from "./ui";
import { Skills } from "./Skills";

type Tab = "agents" | "automation" | "learning" | "runs" | "skills";

const TRIGGERS = [
  { id: "review", label: "Code review", runKind: "review" },
  { id: "debug", label: "Debugging", runKind: "debug" },
  { id: "qa", label: "QA / tests", runKind: "debug" },
  { id: "security", label: "Security review", runKind: "review" },
  { id: "enrich", label: "Folder enrichment", runKind: "enrich" },
];

const AUTOMATION_RECIPES = [
  { id: "brief", title: "Morning workspace briefing", cadence: "Daily · 08:00", hour: 8, minute: 0, weekday: null as number | null, recurrence: "daily", detail: "Summarise what changed in the workspace in the last day, flag risks and list the next three actions with file citations.", prompt: "Give me a concise morning briefing for this workspace: summarise what changed recently from the files and folder memory, flag open risks or failing checks, and list the next three prioritised actions with exact file paths." },
  { id: "eod", title: "End-of-day work log", cadence: "Daily · 17:00", hour: 17, minute: 0, weekday: null, recurrence: "daily", detail: "Write a short work log of today's changes and activity into a new chat and folder memory.", prompt: "Write a concise end-of-day work log from today's workspace changes, tool results and folder memory. Note what was completed, what is still in progress, and any follow-ups with exact file paths." },
  { id: "health", title: "Weekly workspace health check", cadence: "Weekly · Mon 08:00", hour: 8, minute: 0, weekday: 1, recurrence: "weekly", detail: "Review stale files, TODOs, failing test hints and structural risks in the workspace.", prompt: "Run a weekly workspace health check: scan the project for stale or orphaned files, TODO/FIXME items, obvious error-handling gaps and failing-test clues. Return a prioritised report with exact file paths and suggested next steps." },
  { id: "security", title: "Secrets & dependency sweep", cadence: "Weekly · Fri 14:00", hour: 14, minute: 0, weekday: 5, recurrence: "weekly", detail: "Look for accidentally committed secrets, risky configs and outdated dependency hints.", prompt: "Perform a read-only security and dependency sweep of this workspace: flag any committed secrets or tokens (do not print their values), risky configuration, and clearly outdated dependency versions. Report findings with file paths and remediation steps." },
  { id: "backup", title: "Encrypted backup reminder", cadence: "Weekly · Fri 15:30", hour: 15, minute: 30, weekday: 5, recurrence: "weekly", detail: "Remind you to export an encrypted vault backup and verify the latest copy.", prompt: "Remind me to export an encrypted .ionityvault backup from Settings → Vault & privacy and verify that the latest backup file exists in my download folder. Summarise what the backup protects in two lines." },
  { id: "learning", title: "AI memory & learning review", cadence: "Weekly · Sun 18:00", hour: 18, minute: 0, weekday: 0, recurrence: "weekly", detail: "Review the AEDi/ learning folder and memories; summarise what was learned and suggest refinements.", prompt: "Review the local AEDi/ folder (README.md, BREADCRUMBS.md, INDEX.json, model.json, preferences.json and frames/) together with saved memories. Summarise what the AI learned this week and suggest concrete preference or memory refinements." },
];

function nextDueIso(hour: number, minute: number, weekday: number | null): string {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setHours(hour, minute, 0, 0);
  if (weekday !== null) {
    const diff = (weekday - d.getDay() + 7) % 7;
    if (diff === 0 && d.getTime() <= Date.now()) d.setDate(d.getDate() + 7);
    else d.setDate(d.getDate() + diff);
  } else if (d.getTime() <= Date.now()) {
    d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

function formatTaskWhen(iso: string | null): string {
  if (!iso) return "unscheduled";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function makeInput(agent: SubAgent): SubAgentInput {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    system_prompt: agent.system_prompt,
    trigger: agent.trigger,
    enabled: agent.enabled,
    inherit_model: agent.inherit_model,
    connection_id: agent.connection_id,
    model: agent.model,
  };
}

export function AediPage({
  bootstrap,
  dashboard,
  onRefresh,
  onNavigate,
  onOpenFolder,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  onNavigate: (view: "connectors" | "chat" | "workspace") => void;
  onOpenFolder: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("agents");
  const [state, setState] = useState<AediState | null>(null);
  const [hub, setHub] = useState<AiHubView | null>(null);
  const [ml, setMl] = useState<MlStatus | null>(null);
  const [grants, setGrants] = useState<PathGrant[]>([]);
  const [grantMode, setGrantMode] = useState<"read" | "write">("read");
  const [grantBusy, setGrantBusy] = useState(false);
  const [mlBusy, setMlBusy] = useState(false);
  const [mlFolder, setMlFolder] = useState<MlFolderReport | null>(null);
  const [mlFolderBusy, setMlFolderBusy] = useState(false);
  const [insights, setInsights] = useState<MlInsights | null>(null);
  const [insightsBusy, setInsightsBusy] = useState(false);
  const [locationTree, setLocationTree] = useState<TreeEntry[]>([]);
  const [locationTreeLoading, setLocationTreeLoading] = useState(false);
  const [envScan, setEnvScan] = useState<EnvScanResult | null>(null);
  const [envScanLoading, setEnvScanLoading] = useState(false);
  const [tasks, setTasks] = useState<ChatTask[]>([]);
  const [recipeBusy, setRecipeBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [running, setRunning] = useState<string | null>(null);
  const [busyAgent, setBusyAgent] = useState<string | null>(null);
  const [reportRun, setReportRun] = useState<AediRun | null>(null);
  const [editing, setEditing] = useState<SubAgent | "new" | null>(null);
  const [budget, setBudget] = useState(String(bootstrap.settings.aedi_runs_per_hour || 6));
  const [prefBusy, setPrefBusy] = useState<string | null>(null);

  // sub-agent form
  const [fName, setFName] = useState("");
  const [fDesc, setFDesc] = useState("");
  const [fPrompt, setFPrompt] = useState("");
  const [fTrigger, setFTrigger] = useState("review");
  const [fInherit, setFInherit] = useState(true);
  const [fConn, setFConn] = useState("");
  const [fModel, setFModel] = useState("");
  const [savingAgent, setSavingAgent] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [s, h, mlStatus, grantList] = await Promise.all([api.getAediState(), api.getAiHub(), api.getMlStatus(), api.listPathGrants()]);
      setState(s);
      setHub(h);
      setMl(mlStatus);
      setGrants(grantList);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const loadTasks = useCallback(async () => {
    try { setTasks(await api.listTasks()); } catch { /* task list is best-effort */ }
  }, []);
  useEffect(() => { void loadTasks(); }, [loadTasks]);
  useEffect(() => { setBudget(String(bootstrap.settings.aedi_runs_per_hour || 6)); }, [bootstrap.settings.aedi_runs_per_hour]);

  const workspace = dashboard.workspace;
  const runsCount = state?.runs.length ?? 0;

  const loadEnvironment = useCallback(async () => {
    setEnvScanLoading(true);
    try {
      setEnvScan(await api.envScan());
    } catch {
      /* environment scan is best-effort */
    } finally {
      setEnvScanLoading(false);
    }
  }, []);

  // Location: chosen project file structure where the active project files are saved.
  useEffect(() => {
    if (tab !== "learning") return;
    if (!workspace?.path) {
      setLocationTree([]);
      return;
    }
    let cancelled = false;
    setLocationTreeLoading(true);
    api.workspaceTree(workspace.path)
      .then((entries) => { if (!cancelled) setLocationTree(entries); })
      .catch(() => { if (!cancelled) setLocationTree([]); })
      .finally(() => { if (!cancelled) setLocationTreeLoading(false); });
    return () => { cancelled = true; };
  }, [tab, workspace?.path, mlFolder?.generated_at, mlFolder?.folder]);

  useEffect(() => {
    if (tab === "learning") void loadEnvironment();
  }, [tab, loadEnvironment]);

  const runAedi = async (kind: string) => {
    if (!workspace) {
      toast("error", "Open a workspace before running AEDi.");
      return;
    }
    setRunning(kind);
    try {
      const result = await api.runAedi(kind, workspace.path, null);
      toast("success", `${result.run.title} finished in ${formatDuration(result.run.duration_ms)} · ${result.run.summary}`);
      setTab("runs");
      await load();
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
      await load().catch(() => {});
    } finally {
      setRunning(null);
    }
  };

  const toggleAgent = async (agent: SubAgent, enabled: boolean) => {
    setBusyAgent(agent.id);
    try {
      await api.toggleSubagent(agent.id, enabled);
      await load();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAgent(null);
    }
  };

  const openEditor = (agent: SubAgent | "new") => {
    setEditing(agent);
    if (agent === "new") {
      setFName("");
      setFDesc("");
      setFPrompt("");
      setFTrigger("review");
      setFInherit(true);
      setFConn("");
      setFModel("");
    } else {
      setFName(agent.name);
      setFDesc(agent.description);
      setFPrompt(agent.system_prompt);
      setFTrigger(agent.trigger);
      setFInherit(agent.inherit_model);
      setFConn(agent.connection_id);
      setFModel(agent.model);
    }
  };

  const selectedConnModels = useMemo(() => hub?.connections.find((c) => c.id === fConn)?.models ?? [], [hub, fConn]);

  const saveAgent = async (event: FormEvent) => {
    event.preventDefault();
    if (!fName.trim() || !fPrompt.trim()) return;
    setSavingAgent(true);
    try {
      await api.saveSubagent({
        id: editing !== "new" && editing ? editing.id : null,
        name: fName.trim(),
        description: fDesc.trim(),
        system_prompt: fPrompt.trim(),
        trigger: fTrigger,
        inherit_model: fInherit,
        connection_id: fInherit ? "" : fConn,
        model: fInherit ? "" : fModel,
      });
      setEditing(null);
      await load();
      await onRefresh();
      toast("success", editing === "new" ? "Sub-agent added under AEDi." : "Sub-agent updated.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAgent(false);
    }
  };

  const removeAgent = async (agent: SubAgent) => {
    if (!window.confirm(`Delete the custom sub-agent “${agent.name}”?`)) return;
    setBusyAgent(agent.id);
    try {
      await api.deleteSubagent(agent.id);
      await load();
      toast("success", "Sub-agent deleted.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAgent(null);
    }
  };

  const chooseGrant = async () => {
    try {
      const picked = await open({ title: grantMode === "write" ? "Choose a drive or folder the agent may read and write" : "Choose a drive or folder the agent may read", directory: true, multiple: false });
      if (typeof picked !== "string" || !picked) return;
      setGrantBusy(true);
      setGrants(await api.addPathGrant(picked, grantMode));
      await onRefresh();
      toast("success", `${picked} granted (${grantMode}) to agent runs and logged in .ionity.ai.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setGrantBusy(false);
    }
  };

  const removeGrant = async (path: string) => {
    setGrantBusy(true);
    try {
      setGrants(await api.removePathGrant(path));
      await onRefresh();
      toast("success", "Path grant removed.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setGrantBusy(false);
    }
  };

  const scheduleRecipe = async (recipe: typeof AUTOMATION_RECIPES[number]) => {
    if (recipeBusy) return;
    setRecipeBusy(recipe.id);
    try {
      await api.saveTask({
        title: recipe.title,
        detail: recipe.detail,
        project_id: null,
        due_at: nextDueIso(recipe.hour, recipe.minute, recipe.weekday),
        recurrence: recipe.recurrence,
        prompt: recipe.prompt,
      });
      await loadTasks();
      toast("success", `${recipe.title} scheduled — runs on the OpenCode engine while Fusion is unlocked.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRecipeBusy(null);
    }
  };

  const scheduleRecommended = async () => {
    if (recipeBusy) return;
    setRecipeBusy("recommended");
    try {
      let made = 0;
      for (const id of ["brief", "health"]) {
        const recipe = AUTOMATION_RECIPES.find((r) => r.id === id);
        if (!recipe) continue;
        const exists = tasks.some((t) => t.status === "open" && t.title === recipe.title);
        if (exists) continue;
        await api.saveTask({ title: recipe.title, detail: recipe.detail, project_id: null, due_at: nextDueIso(recipe.hour, recipe.minute, recipe.weekday), recurrence: recipe.recurrence, prompt: recipe.prompt });
        made += 1;
      }
      await loadTasks();
      toast("success", made > 0 ? `Autopilot enabled ${made} recommended automation${made === 1 ? "" : "s"} — morning briefing + weekly workspace health check.` : "Recommended automations are already scheduled.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRecipeBusy(null);
    }
  };

  const rebuildMl = async () => {
    setMlBusy(true);
    try {
      setMl(await api.rebuildMlArtifacts());
      toast("success", "AEDi artifacts rebuilt in the local AEDi/ folder.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMlBusy(false);
    }
  };

  const loadInsights = useCallback(async (quiet = true) => {
    if (!quiet) setInsightsBusy(true);
    try {
      setInsights(await api.getMlInsights());
    } catch (err) {
      if (!quiet) toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setInsightsBusy(false);
    }
  }, [toast]);

  const refreshInsights = async () => {
    setInsightsBusy(true);
    try {
      await publishMl(true);
      await loadInsights(true);
      toast("success", "User profile, engagement and working ways refreshed.");
    } finally {
      setInsightsBusy(false);
    }
  };

  const publishMl = async (quiet = false) => {
    if (mlFolderBusy) return;
    setMlFolderBusy(true);
    try {
      const report = await api.publishMlFolder();
      setMlFolder(report);
      await loadInsights(true);
      if (!quiet) toast("success", report.skipped ? report.message : `AEDi folder published: ${report.vectors} vectors · ${report.memories} memories · ${report.frames} memory frame(s) · ${report.files.length} files in ${report.folder}`);
    } catch (err) {
      if (!quiet) toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMlFolderBusy(false);
    }
  };

  // The app publishes the local AEDi folder every 30s; reflect those updates and refresh when Learning opens.
  useEffect(() => {
    const onPublished = (event: Event) => {
      const detail = (event as CustomEvent<MlFolderReport>).detail;
      if (detail) setMlFolder(detail);
    };
    window.addEventListener("fusion-ml-published", onPublished);
    return () => window.removeEventListener("fusion-ml-published", onPublished);
  }, []);

  useEffect(() => {
    if (tab === "learning" && !mlFolder) void publishMl(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const updatePref = async (key: string, patch: Record<string, unknown>, message?: string) => {
    setPrefBusy(key);
    try {
      await api.updatePreferences(patch);
      await onRefresh();
      await load();
      if (message) toast("success", message);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPrefBusy(null);
    }
  };

  return (
    <div className="page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><BrainCircuit size={13} /> AEDi · agentic layer</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>AEDi does the work. Main AI orchestrates.</h1>
          <p className="page-sub">AEDi is loaded by its own connected model — or inherits the Main AI. It enriches folders, reviews code, hunts bugs and runs specialist sub-agents, always logging results to <span className="mono">.ionity.ai</span>.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runAedi("debug")} disabled={!workspace || !!running || !state?.aedi_configured} title={!workspace ? "Open a workspace first" : "Run debugger + QA sub-agents"}>
            {running === "debug" ? <span className="spinner" /> : <Terminal size={14} />} Debug pass
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runAedi("enrich")} disabled={!workspace || !!running || !state?.aedi_configured} title="Librarian writes the folder narrative and tags">
            {running === "enrich" ? <span className="spinner" /> : <Sparkles size={14} />} Enrich folder
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void runAedi("review")} disabled={!workspace || !!running || !state?.aedi_configured} title={!state?.aedi_configured ? "Assign the AEDi role in Connections first" : "Run Code Reviewer + Security Reviewer"}>
            {running === "review" ? <span className="spinner" /> : <Play size={14} />} {running === "review" ? "AEDi is reviewing…" : "Run review"}
          </button>
        </div>
      </div>

      {!state?.aedi_configured && !loading ? (
        <div className="banner warn mb-16">
          <CircleAlert size={16} />
          <div className="grow"><b>AEDi has no model yet.</b> Connect a provider or account in Connections → AI Providers and assign the AEDi role. Quick Scan can detect connected OpenCode accounts and keys on this PC.</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("connectors")}>Open Connections</button>
        </div>
      ) : null}
      {!workspace ? (
        <div className="banner info mb-16"><CircleAlert size={16} /><div className="grow">Open a workspace to let AEDi review files and enrich its folder memory.</div><button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("workspace")}>Workspace</button></div>
      ) : null}

      <div className="hub-tabs mb-16">
        <button type="button" className={tab === "agents" ? "active" : ""} onClick={() => setTab("agents")}><Bot size={14} /> Agents</button>
        <button type="button" className={tab === "automation" ? "active" : ""} onClick={() => setTab("automation")}><Workflow size={14} /> Automation</button>
        <button type="button" className={tab === "learning" ? "active" : ""} onClick={() => setTab("learning")}><GraduationCap size={14} /> Learning{ml?.examples ? <span className="badge">{ml.examples}</span> : null}</button>
        <button type="button" className={tab === "runs" ? "active" : ""} onClick={() => setTab("runs")}><Clock size={14} /> Runs{runsCount ? <span className="badge">{runsCount}</span> : null}</button>
        <button type="button" className={tab === "skills" ? "active" : ""} onClick={() => setTab("skills")}><Sparkles size={14} /> Skills</button>
      </div>

      {error ? <div className="banner error mb-16"><CircleAlert size={15} /> {error}</div> : null}

      {tab === "skills" ? (
        <Skills onRefresh={onRefresh} embedded />
      ) : loading && !state ? (
        <div className="card card-pad row muted"><Spinner /> Loading AEDi…</div>
      ) : state ? (
        <>
          {tab === "agents" ? (
            <>
              <div className="grid-2 mb-16">
                <div className="card card-pad">
                  <div className="row-between mb-8">
                    <div className="card-title"><Network size={16} /> Main AI · Orchestrator</div>
                    <span className="badge badge-blue">User-facing</span>
                  </div>
                  <div className="small muted" style={{ lineHeight: 1.6 }}>Handles normal chat answers with RAG, decides when work belongs to AEDi, and stays the single voice talking to you.</div>
                  <div className="model-pill mt-12"><span className="status-dot green" /> <span className="ellipsis">{state.orchestrator_model}</span></div>
                  <div className="row wrap gap-8 mt-12">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("connectors")}>Change model</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("chat")}>Open chat</button>
                  </div>
                </div>
                <div className="card card-pad" style={{ background: "linear-gradient(160deg, var(--brand-softer), var(--surface))" }}>
                  <div className="row-between mb-8">
                    <div className="card-title"><BrainCircuit size={16} /> AEDi Core · Agent runtime</div>
                    <span className={cls("badge", state.aedi_configured ? "badge-green" : "badge-amber")}>{state.aedi_configured ? "Ready" : "Needs a model"}</span>
                  </div>
                  <div className="small muted" style={{ lineHeight: 1.6 }}>Runs the pipeline: folder enrichment, code quality and error review, debugging, QA and security passes through specialist sub-agents. Accepts delegated jobs from Main AI.</div>
                  <div className="model-pill mt-12"><span className={cls("status-dot", state.aedi_configured ? "green" : "amber")} /> <span className="ellipsis">{state.aedi_model}</span></div>
                  <div className="row wrap gap-8 mt-12">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("connectors")}>Assign AEDi model</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab("automation")}>Pipeline settings</button>
                  </div>
                </div>
              </div>

              <div className="row-between mb-12">
                <div>
                  <div className="card-title"><Bot size={16} /> Sub-agents under AEDi</div>
                  <div className="card-sub">Specialists AEDi calls in sequence for a run. Each inherits AEDi's model unless you override it.</div>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEditor("new")}><Plus size={14} /> Add sub-agent</button>
              </div>

              <div className="grid-2">
                {state.subagents.map((agent) => (
                  <article key={agent.id} className={cls("card skill-card", !agent.enabled && "disabled")}>
                    <div className="row-between" style={{ alignItems: "flex-start" }}>
                      <div className="row gap-8">
                        <div className={cls("skill-icon", !agent.builtin && "custom")}>{agent.trigger === "security" ? <ShieldCheck size={17} /> : agent.trigger === "review" ? <Code2 size={17} /> : agent.trigger === "enrich" ? <Sparkles size={17} /> : <Terminal size={17} />}</div>
                        <div>
                          <div className="skill-name" style={{ fontSize: 14.5 }}>{agent.name}</div>
                          <div className="row wrap gap-6 mt-4">
                            <span className="badge badge-blue">{TRIGGERS.find((t) => t.id === agent.trigger)?.label ?? agent.trigger}</span>
                            <span className={cls("badge", agent.builtin ? "" : "badge-violet")}>{agent.builtin ? "Built-in" : "Custom"}</span>
                          </div>
                        </div>
                      </div>
                      <Toggle checked={agent.enabled} onChange={(next) => void toggleAgent(agent, next)} disabled={busyAgent === agent.id} label={`Toggle ${agent.name}`} />
                    </div>
                    <div className="skill-desc" style={{ marginTop: 2 }}>{truncate(agent.description, 170)}</div>
                    <div className="skill-foot">
                      <span className="badge">{agent.inherit_model ? "Inherits AEDi model" : truncate(`${hub?.connections.find((c) => c.id === agent.connection_id)?.label ?? "Custom"}: ${agent.model.split("/").pop()}`, 34)}</span>
                      <span className="grow" />
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditor(agent)}><Pencil size={13} /> Edit</button>
                      {!agent.builtin ? <button type="button" className="icon-btn danger" title="Delete sub-agent" onClick={() => void removeAgent(agent)} disabled={busyAgent === agent.id}><Trash2 size={14} /></button> : null}
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : null}

          {tab === "automation" ? (
            <div className="settings-stack" style={{ maxWidth: 920 }}>
              <section className="card section-card">
                <div className="section-title"><Workflow size={17} /> Pipeline automation</div>
                <div className="section-desc">Opt in per PC. Basic indexing stays free and instant; these switches let AEDi spend model calls on deep passes. Every run is capped by the hourly budget and logged to <span className="mono">.ionity.ai</span>.</div>
                <div className="toggle-row">
                  <div><div className="tr-title">Enrich folder notes after indexing</div><div className="tr-desc">The Librarian sub-agent writes a short “what is alive in this folder” narrative and tags into the root <span className="mono">.ionity.ai</span> after each index.</div></div>
                  <Toggle checked={bootstrap.settings.aedi_auto_enrich} onChange={(v) => void updatePref("aedi_auto_enrich", { aedi_auto_enrich: v }, v ? "AEDi will enrich folder notes after indexing." : "Folder enrichment automation off.")} disabled={prefBusy === "aedi_auto_enrich"} label="Auto enrich folders" />
                </div>
                <div className="toggle-row">
                  <div><div className="tr-title">Review changed files after indexing</div><div className="tr-desc">Runs the code review + security pass on the most recently changed files and appends findings to the folder memory. Findings are advisory; files are not edited.</div></div>
                  <Toggle checked={bootstrap.settings.aedi_auto_review} onChange={(v) => void updatePref("aedi_auto_review", { aedi_auto_review: v }, v ? "AEDi will review changed files after indexing." : "Code review automation off.")} disabled={prefBusy === "aedi_auto_review"} label="Auto review after index" />
                </div>
                <div className="toggle-row">
                  <div><div className="tr-title">Hourly run budget</div><div className="tr-desc">Maximum AEDi runs (manual and automatic) in any rolling hour. Currently used: <b>{state.runs_last_hour}</b> of {state.runs_per_hour}. AEDi refuses runs beyond this budget.</div></div>
                  <div className="row gap-8">
                    <input className="input" type="number" min={1} max={100} value={budget} onChange={(e) => setBudget(e.target.value)} style={{ width: 84 }} />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { const n = Number(budget); if (!Number.isFinite(n) || n < 1) { toast("error", "Budget must be at least 1."); return; } void updatePref("aedi_auto_budget", { aedi_runs_per_hour: Math.round(n) }, "AEDi run budget updated."); }} disabled={prefBusy === "aedi_auto_budget"}>Save</button>
                  </div>
                </div>
              </section>

              <section className="card section-card">
                <div className="section-title"><ShieldCheck size={17} /> Agent access &amp; permission mode</div>
                <div className="section-desc">Controls the OpenCode workspace Agent mode (Chat → Agent). Agent runs receive the workspace plus any granted paths. Every grant and cache access is logged in <span className="mono">.ionity.ai</span> for safety review.</div>
                <div className="row-between mb-8" style={{ gap: 16, alignItems: "flex-start" }}>
                  <div>
                    <div className="tr-title">Permission mode</div>
                    <div className="tr-desc">
                      {bootstrap.settings.agent_permission_mode === "speedy" ? "Speedy: auto-approves all agent tools and roads — no confirmation prompts. Use only in folders you trust." : bootstrap.settings.agent_permission_mode === "strict" ? "Strict: never auto-approves tools; critical operations are refused rather than pre-approved." : "Balanced (default): Fusion asks before each tool-using agent run (critical actions), and grants apply only after you confirm."}
                    </div>
                  </div>
                  <div className="segmented">
                    {(["strict", "balanced", "speedy"] as const).map((m) => (
                      <button key={m} type="button" className={((bootstrap.settings.agent_permission_mode || "balanced") === m) ? "active" : ""} onClick={() => void updatePref("agent_perm", { agent_permission_mode: m }, `Agent permission mode: ${m}.`)} disabled={prefBusy === "agent_perm"}>
                        {m === "strict" ? "Strict" : m === "balanced" ? "Balanced" : "Speedy"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="toggle-row">
                  <div><div className="tr-title">Read-only access to downloads &amp; cache</div><div className="tr-desc">Lets agent runs inspect Fusion's download/cache folder (connector caches, backups) when needed. Access is logged; writes are not permitted by this grant.</div></div>
                  <Toggle checked={bootstrap.settings.agent_read_downloads} onChange={(v) => void updatePref("agent_dl", { agent_read_downloads: v }, v ? "Agent cache/download read access enabled and logged." : "Agent cache/download access disabled.")} disabled={prefBusy === "agent_dl"} label="Agent read downloads" />
                </div>
                <div className="toggle-row" style={{ display: "block" }}>
                  <div className="row-between mb-8">
                    <div><div className="tr-title">Extra drives &amp; folders for the agent</div><div className="tr-desc">Grant any drive or folder read or full read/write permission. Grants are stored encrypted and included in agent runs; read-only grants must not be written to.</div></div>
                    <div className="row gap-8" style={{ flex: "none" }}>
                      <div className="segmented">
                        <button type="button" className={grantMode === "read" ? "active" : ""} onClick={() => setGrantMode("read")}>Read</button>
                        <button type="button" className={grantMode === "write" ? "active" : ""} onClick={() => setGrantMode("write")}>Read + write</button>
                      </div>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void chooseGrant()} disabled={grantBusy}>{grantBusy ? <span className="spinner" /> : <FolderPlus size={14} />} Add folder / drive…</button>
                    </div>
                  </div>
                  {grants.length === 0 ? <div className="small muted">No extra paths granted. The agent works only in the active workspace (plus read-only downloads if enabled).</div> : (
                    <div className="col gap-8">
                      {grants.map((g) => (
                        <div className="provider-row" key={g.path}>
                          <div className="connector-icon">{g.path.toLowerCase().startsWith("c:") || /^[a-z]:\\?$/i.test(g.path) ? <HardDrive size={16} /> : <FolderOpen size={16} />}</div>
                          <div className="grow"><div className="strong mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{g.path}</div><div className="small muted mt-4">granted {relativeTime(g.added_at)}</div></div>
                          <span className={cls("badge", g.mode === "write" ? "badge-amber" : "badge-green")}>{g.mode === "write" ? "Read + write" : "Read only"}</span>
                          <button type="button" className="icon-btn danger" title="Remove grant" onClick={() => void removeGrant(g.path)} disabled={grantBusy}><Trash2 size={14} /></button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="card section-card">
                <div className="section-title"><ArrowRightLeft size={17} /> Orchestration &amp; handoff sync</div>
                <div className="section-desc">With orchestration ON, Main AI automatically hands hands-on workloads (create, build, fix, run, test, connect…) to the <b>Agent</b> using the AEDi/secondary model. Both share this conversation, the workspace, memory, AEDi folder and tools, so work carries across handoffs in both directions. Use the <b>Hand off to Agent / Main AI</b> button under any reply to move the thread deliberately.</div>
                <div className="toggle-row">
                  <div>
                    <div className="tr-title">Orchestration — Main AI ↔ Agent handoff <span className={cls("badge", bootstrap.settings.auto_delegate ? "badge-green" : "")} style={{ marginLeft: 6 }}>{bootstrap.settings.auto_delegate ? "Active" : "Off"}</span></div>
                    <div className="tr-desc">Default ON. Main AI answers questions read-only and delegates workloads to the Agent; results return in the same thread with a “Main AI → Agent” badge. Click the Orchestration pill in Chat to toggle quickly.</div>
                  </div>
                  <Toggle checked={bootstrap.settings.auto_delegate} onChange={(v) => void updatePref("auto_delegate", { auto_delegate: v }, v ? "Orchestration ON — Main AI will hand workloads to the Agent." : "Orchestration OFF.")} disabled={prefBusy === "auto_delegate"} label="Orchestration Main AI to Agent handoff" />
                </div>
              </section>

              <section className="card section-card">
                <div className="row-between mb-8" style={{ alignItems: "center" }}>
                  <div className="section-title"><CalendarClock size={17} /> Automation recipes</div>
                  <div className="row wrap gap-8" style={{ alignItems: "center" }}>
                    <span className="badge badge-blue">{tasks.filter((t) => t.status === "open").length} scheduled</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void scheduleRecommended()} disabled={!!recipeBusy} title="One click: schedule the Morning workspace briefing and Weekly workspace health check">
                      {recipeBusy === "recommended" ? <span className="spinner" /> : <Sparkles size={13} />} Auto-enable recommended
                    </button>
                  </div>
                </div>
                <div className="section-desc">One-click automations that run on the OpenCode engine while Fusion is unlocked. Each recipe becomes a scheduled task (Chat → Tasks) and logs its result as a new chat — edit, pause or delete them there.</div>
                <div className="recipe-grid">
                  {AUTOMATION_RECIPES.map((recipe) => {
                    const existing = tasks.find((t) => t.status === "open" && t.title === recipe.title);
                    return (
                      <div className="recipe-card" key={recipe.id}>
                        <div className="row-between" style={{ gap: 8, alignItems: "flex-start" }}>
                          <div className="grow">
                            <div className="recipe-title">{recipe.title}</div>
                            <div className="small muted" style={{ marginTop: 3, lineHeight: 1.5 }}>{recipe.detail}</div>
                          </div>
                          <span className="badge">{recipe.cadence}</span>
                        </div>
                        <div className="row wrap gap-8 mt-8" style={{ alignItems: "center" }}>
                          <button
                            type="button"
                            className={cls("btn btn-sm", existing ? "btn-soft" : "btn-secondary")}
                            disabled={!!existing || !!recipeBusy}
                            title={existing ? "Already scheduled — manage it in Chat → Tasks" : `Schedule: ${recipe.cadence}`}
                            onClick={() => void scheduleRecipe(recipe)}
                          >
                            {recipeBusy === recipe.id ? <span className="spinner" /> : existing ? <Check size={13} /> : <Plus size={13} />} {existing ? "Scheduled" : "Schedule"}
                          </button>
                          {existing ? <span className="small muted">next {formatTaskWhen(existing.due_at)}</span> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="row wrap gap-8 mt-10" style={{ alignItems: "center" }}>
                  <span className="small muted">Need a different time or prompt? Add a custom task in Chat → Tasks. Automations share the vault, workspace and AEDi folder with Main AI and the Agent.</span>
                  <span className="grow" />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("chat")}>Open Chat → Tasks</button>
                </div>
              </section>

              <section className="card section-card">
                <div className="section-title"><Network size={17} /> How Main AI and AEDi work together</div>
                <div className="section-desc" style={{ marginBottom: 0 }}>Main AI is the orchestrator you talk to. When orchestration is active it hands hands-on work to the Agent (AEDi/secondary model) with the shared thread, workspace, memory and tools; both can hand work back and forth using the badge under any reply. Switch to <b>AEDi</b> mode to send a request straight to AEDi's runtime, or run structured passes here. AEDi writes a summary into the run history, the folder memory and your activity log. Pipeline runs are advisory — only Agent mode can execute edits, under the permission mode above.</div>
              </section>
            </div>
          ) : null}

          {tab === "learning" ? (
            <div className="settings-stack" style={{ maxWidth: 960 }}>
              <div className="grid-3">
                <div className="card stat-card"><div className="stat-top"><span>Feedback learned</span><span className="stat-icon green"><GraduationCap size={15} /></span></div><div className="stat-value">{ml?.examples ?? 0}</div><div className="stat-sub">{ml?.feedback_up ?? 0} helpful · {ml?.feedback_down ?? 0} not helpful</div></div>
                <div className="card stat-card"><div className="stat-top"><span>RAG blend after learning</span><span className="stat-icon"><BrainCircuit size={15} /></span></div><div className="stat-value" style={{ fontSize: 20, paddingTop: 5 }}>{Math.round((ml?.vector_weight ?? 0.62) * 100)}% vectors · {Math.round((ml?.keyword_weight ?? 0.38) * 100)}% keywords</div><div className="stat-sub">Memory boost {(ml?.memory_boost ?? 0.06).toFixed(2)} · updated live per feedback</div></div>
                <div className="card stat-card"><div className="stat-top"><span>AEDi folder · local</span><span className="stat-icon violet"><HardDrive size={15} /></span></div><div className="stat-value" style={{ fontSize: 20, paddingTop: 5 }}>{mlFolder ? `${mlFolder.vectors} vectors` : "AEDi/ folder"}</div><div className="stat-sub">{mlFolder ? `${mlFolder.memories} memories · ${mlFolder.frames} frames · ${mlFolder.indexed ? "indexed" : "not indexed"}` : "README.md · BREADCRUMBS.md · semantic index · memory"}</div></div>
              </div>
              <section className="card section-card">
                <div className="row-between mb-8">
                  <div className="section-title"><GraduationCap size={17} /> AEDi folder — local ML pipeline, memory &amp; semantic index</div>
                  <div className="row wrap gap-8">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void publishMl(false)} disabled={mlFolderBusy} title="Write README.md, BREADCRUMBS.md (from .ionity.ai folder notes), memory, vectors/semantic index, frames, dataset/model/preferences and INDEX.json into the local AEDi/ folder and index the readable notes"><HardDrive size={14} /> {mlFolderBusy ? "Publishing…" : "Publish AEDi folder now"}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void rebuildMl()} disabled={mlBusy}>{mlBusy ? <span className="spinner" /> : <Workflow size={14} />} Rebuild artifacts</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { const dir = mlFolder?.folder || ml?.ml_dir; if (dir) openPath(dir).catch((e) => toast("error", String(e))); }}><FolderOpen size={14} /> Open AEDi/ folder</button>
                  </div>
                </div>
                <div className="section-desc">Every “Helpful / Not helpful” rating in Chat updates retrieval weights in real time (vector vs keyword balance, memory boost, per-file and per-tag boosts), writes a stripped example, and refreshes a separate <b>AEDi learning profile</b> memory that RAG recalls. Artifacts live in the local <span className="mono">{ml?.ml_dir || "AEDi"}</span> folder for copy/export/inspection. This folder is LOCAL to this PC — never telemetry, never uploaded. API keys, tokens and emails are stripped before anything is stored. This is lightweight online preference learning — not neural network weight training.</div>
                <div className="banner info mb-12">
                  <HardDrive size={15} />
                  <div>
                    <b>AI-owned AEDi folder — refreshed automatically every 30 seconds{mlFolder?.generated_at ? ` · last publish ${relativeTime(mlFolder.generated_at)}` : ""}.</b>
                    <div className="small" style={{ marginTop: 3 }}>Main AI and the Agent are reminded on every turn that they can read and write <span className="mono">{mlFolder?.folder || ml?.ml_dir || "ml"}</span> — <span className="mono">profile.json + USER_PROFILE.md</span>, <span className="mono">ways.json + WAYS.md</span>, <span className="mono">engagement.json + ENGAGEMENT.md</span>, <span className="mono">vectors.jsonl</span>, <span className="mono">vectors.json</span>, <span className="mono">memories.json</span>, segmented memory <span className="mono">frames/*.json + .md</span>, <span className="mono">dataset.jsonl</span>, <span className="mono">model.json</span>, <span className="mono">preferences.json</span>, <span className="mono">README.md</span> and <span className="mono">INDEX.json</span>. Unchanged content is skipped automatically.</div>
                    {mlFolder?.message ? <div className="small muted" style={{ marginTop: 3 }}>{mlFolder.message}</div> : null}
                  </div>
                </div>
                <div className="kv-grid mb-12">
                  <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">Dataset (stripped JSONL)</span><span className="v mono" style={{ fontSize: 11.5 }}>{ml?.dataset_path || "—"}</span></div>
                  <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">Model &amp; preferences</span><span className="v mono" style={{ fontSize: 11.5 }}>{ml?.model_path || "—"} · {ml?.preferences_path || "—"}</span></div>
                  <div className="kv"><span className="k">Last online update</span><span className="v">{ml?.updated_at ? relativeTime(ml.updated_at) : "No feedback yet"}</span></div>
                  <div className="kv"><span className="k">Memory relation</span><span className="v">“AEDi learning profile” memory (searchable in Memory &amp; RAG)</span></div>
                </div>
                <div className="row wrap gap-8">
                  {(ml?.top_paths ?? []).slice(0, 8).map((p) => <span key={p.key} className={cls("tag", p.weight > 0 ? "tag-pos" : "tag-neg")}>{p.weight > 0 ? "+" : ""}{p.weight.toFixed(2)} · {p.key}</span>)}
                  {(ml?.top_tags ?? []).slice(0, 6).map((t) => <span key={t.key} className={cls("tag", t.weight > 0 ? "tag-pos" : "tag-neg")}>#{t.key} {t.weight > 0 ? "+" : ""}{t.weight.toFixed(2)}</span>)}
                  {(!ml || (ml.top_paths.length === 0 && ml.top_tags.length === 0)) ? <span className="small muted">No learned weights yet. Give an assistant reply a thumbs-up or thumbs-down in Chat to start the pipeline.</span> : null}
                </div>
              </section>
              <section className="card section-card">
                <div className="row-between mb-8" style={{ alignItems: "center", gap: 10 }}>
                  <div className="section-title"><FolderOpen size={17} /> Location — chosen project file structure</div>
                  <div className="row wrap gap-8">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenFolder}><FolderOpen size={14} /> Change location</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("workspace")}>Open workspace</button>
                  </div>
                </div>
                <div className="section-desc">Where the active project files are saved. The local <span className="mono">AEDi/</span> folder is written inside this chosen project location (or in app data when no project is open) and never leaves this PC.</div>
                <div className="kv-grid mb-12">
                  <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">Active project location</span><span className="v mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{workspace?.path || "No workspace open — choose a project folder"}</span></div>
                  <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">AEDi folder · local</span><span className="v mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{mlFolder?.folder || ml?.ml_dir || "AEDi"}</span></div>
                  <div className="kv"><span className="k">Project folders</span><span className="v">{locationTree.filter((e) => e.is_dir).length}</span></div>
                  <div className="kv"><span className="k">Project files</span><span className="v">{locationTree.filter((e) => !e.is_dir).length}</span></div>
                </div>
                {!workspace ? (
                  <div className="banner info"><FolderOpen size={15} /><div className="grow">Open a project folder to select where the active project files are saved.</div><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenFolder}>Open folder</button></div>
                ) : locationTreeLoading ? (
                  <div className="row muted small"><Spinner /> Reading the chosen file structure…</div>
                ) : locationTree.length === 0 ? (
                  <div className="small muted">No readable files in this location yet. Add project files or re-index the workspace.</div>
                ) : (
                  <>
                    <div className="aedi-tree mono small" role="tree" aria-label="Chosen project file structure">
                      {locationTree.slice(0, 90).map((entry) => (
                        <div key={entry.relative_path} className="aedi-tree-row" style={{ paddingLeft: 4 + entry.depth * 14 }} title={entry.relative_path}>
                          {entry.is_dir ? <FolderOpen size={13} /> : <FileText size={13} />}
                          <span className={entry.is_dir ? "strong" : ""}>{entry.name}</span>
                          {entry.is_ionity_note ? <span className="badge badge-blue" style={{ padding: "0 6px", fontSize: 9.5 }}>memory · breadcrumb</span> : null}
                          {!entry.is_dir && entry.indexed && !entry.is_ionity_note ? <span className="badge badge-green" style={{ padding: "0 6px", fontSize: 9.5 }}>indexed</span> : null}
                        </div>
                      ))}
                    </div>
                    {locationTree.length > 90 ? <div className="small muted mt-6">…and {locationTree.length - 90} more entries — open Workspace to browse the full tree.</div> : null}
                  </>
                )}
              </section>

              <section className="card section-card">
                <div className="row-between mb-8" style={{ alignItems: "center", gap: 10 }}>
                  <div className="section-title"><Cpu size={17} /> Environment — this PC</div>
                  <div className="row wrap gap-8">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadEnvironment()} disabled={envScanLoading}>{envScanLoading ? <span className="spinner" /> : <RefreshCw size={14} />} Re-scan</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("connectors")}>Connections → Environment</button>
                  </div>
                </div>
                <div className="section-desc">What this machine gives AEDi: local AI runtimes, developer CLIs, API keys and databases. Secret values are never shown — only variable names and masked hints are stored in the encrypted vault and injected into Agent runs.</div>
                {envScanLoading && !envScan ? (
                  <div className="row muted small"><Spinner /> Scanning this PC&apos;s environment…</div>
                ) : (
                  <>
                    <div className="kv-grid mb-12">
                      <div className="kv"><span className="k">Device</span><span className="v">{bootstrap.settings.device.hostname} · {bootstrap.settings.device.os}</span></div>
                      <div className="kv"><span className="k">User · timezone</span><span className="v">{bootstrap.settings.device.username} · {bootstrap.settings.device.timezone}</span></div>
                      <div className="kv"><span className="k">Main AI provider</span><span className="v mono" style={{ fontSize: 11.5 }}>{bootstrap.settings.provider.style} · {bootstrap.settings.provider.model || "not set"}</span></div>
                      <div className="kv"><span className="k">Embeddings</span><span className="v">{bootstrap.settings.embedding.engine === "ollama" ? `Ollama · ${bootstrap.settings.embedding.ollama_model}` : "Local offline vectors"}</span></div>
                      <div className="kv"><span className="k">Permission mode</span><span className="v">{bootstrap.settings.agent_permission_mode || "balanced"} · autopilot {bootstrap.settings.autopilot ? "ON" : "OFF"} · auto-index {bootstrap.settings.auto_index ? "ON" : "OFF"}</span></div>
                      <div className="kv"><span className="k">App data folder</span><span className="v mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{bootstrap.data_dir}</span></div>
                    </div>
                    <div className="row wrap gap-8 mb-8">
                      <span className="badge badge-blue"><Terminal size={11} /> CLIs on PATH: {(envScan?.cli ?? []).filter((c) => c.found).length} found</span>
                      <span className="badge badge-blue"><KeyRound size={11} /> Env API keys: {envScan?.env_keys?.length ?? 0} detected</span>
                      <span className="badge badge-blue"><HardDrive size={11} /> Local AI: {(envScan?.local_ai ?? []).filter((l) => l.online).length} online</span>
                      <span className="badge badge-blue"><FolderOpen size={11} /> Databases: {envScan?.db_profiles?.length ?? 0} saved</span>
                    </div>
                    <div className="col gap-6">
                      <div className="small"><b>Local AI runtimes:</b>{" "}
                        {(envScan?.local_ai ?? []).length === 0 ? <span className="muted">none detected yet</span> : (envScan?.local_ai ?? []).map((l) => <span key={l.id} className={cls("tag", l.online && "tag-pos")} style={{ marginRight: 6 }}>{l.name}: {l.online ? `${l.models.length} model${l.models.length === 1 ? "" : "s"}` : "not detected"}</span>)}
                      </div>
                      <div className="small"><b>CLIs found:</b>{" "}
                        {(envScan?.cli ?? []).filter((c) => c.found).length === 0 ? <span className="muted">none from the tracked list yet</span> : (envScan?.cli ?? []).filter((c) => c.found).slice(0, 12).map((c) => <span key={c.name} className={cls("tag", c.authenticated && "tag-pos")} style={{ marginRight: 6 }}>{c.label}{c.authenticated ? "" : " · sign-in needed"}</span>)}
                      </div>
                      <div className="small"><b>Environment API keys (names only):</b>{" "}
                        {(envScan?.env_keys ?? []).length === 0 ? <span className="muted">none detected in this process</span> : (envScan?.env_keys ?? []).map((k) => <span key={k.name} className="tag" style={{ marginRight: 6 }}>{k.name} · {k.masked}</span>)}
                      </div>
                    </div>
                  </>
                )}
              </section>

              <section className="card section-card">
                <div className="row-between mb-8" style={{ alignItems: "center", gap: 10 }}>
                  <div className="section-title"><Sparkles size={17} /> User profile, engagement &amp; ways</div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshInsights()} disabled={insightsBusy || mlFolderBusy}>
                    {insightsBusy ? <span className="spinner" /> : <Workflow size={14} />} Refresh insights
                  </button>
                </div>
                <div className="section-desc">Living context built from your memories, chats, feedback and automations. It is written to <span className="mono">AEDi/profile.json</span>, <span className="mono">AEDi/engagement.json</span> and <span className="mono">AEDi/ways.json</span> (+ Markdown versions), synced into the encrypted Memory vault as <b>AI User Profile</b>, <b>AI Engagement Snapshot</b> and <b>AI Working Ways</b>, and injected into every Main AI / AEDi / Agent prompt. Personal data stays on this PC.</div>
                {!insights ? (
                  <div className="small muted">Press <b>Refresh insights</b> to build the profile from this vault.</div>
                ) : (() => {
                  const profile = insights.profile ?? {};
                  const engagement = insights.engagement ?? {};
                  const ways = insights.ways ?? {};
                  const focus = profile.focus_areas ?? [];
                  const doRules = profile.rules?.do ?? [];
                  const dontRules = profile.rules?.dont ?? [];
                  const preferred = profile.preferred_sources ?? [];
                  const playbook = ways.playbook ?? [];
                  const directives = ways.agent_directives ?? [];
                  const topics = engagement.top_topics ?? [];
                  const nextActions = engagement.next_best_actions ?? [];
                  const score = Math.max(0, Math.min(100, engagement.score ?? 0));
                  return (
                    <div className="insights-grid">
                      <div className="insight-card">
                        <div className="insight-head"><span className="badge badge-blue">Profile</span><span className="small muted mono">AEDi/profile.json</span></div>
                        <div className="insight-name">{profile.identity?.display_name || "User"} <span className="muted">· {profile.identity?.role || "Workspace owner"}</span></div>
                        <div className="row wrap gap-6 mt-6">
                          {profile.communication?.tone ? <span className="badge badge-green">{profile.communication.tone}</span> : null}
                          {profile.communication?.language ? <span className="badge">{profile.communication.language}</span> : null}
                          {profile.communication?.currency ? <span className="badge">{profile.communication.currency}</span> : null}
                        </div>
                        {focus.length ? <div className="insight-row"><b>Focus areas</b><div className="row wrap gap-6 mt-4">{focus.slice(0, 8).map((f) => <span className="tag" key={f}>{f}</span>)}</div></div> : null}
                        {doRules.length ? <div className="insight-row"><b>Do</b><ul className="insight-list">{doRules.slice(0, 5).map((r) => <li key={r}>{r}</li>)}</ul></div> : null}
                        {dontRules.length ? <div className="insight-row"><b>Don't</b><ul className="insight-list">{dontRules.slice(0, 5).map((r) => <li key={r}>{r}</li>)}</ul></div> : null}
                        {preferred.length ? <div className="insight-row"><b>Preferred sources</b><div className="small muted mono" style={{ overflowWrap: "anywhere" }}>{preferred.slice(0, 4).join(" · ")}</div></div> : null}
                        {!doRules.length && !dontRules.length ? <div className="small muted mt-8">Add memories like “Always use concise ZAR summaries” or “Never publish without written approval” to grow this profile automatically.</div> : null}
                      </div>

                      <div className="insight-card">
                        <div className="insight-head"><span className="badge badge-violet">Ways</span><span className="small muted mono">AEDi/ways.json</span></div>
                        <div className="insight-summary">{ways.summary || "Concise, practical and evidence-first."}</div>
                        {directives.length ? <div className="insight-row"><b>Agent directives</b><ul className="insight-list">{directives.slice(0, 6).map((d) => <li key={d}>{d}</li>)}</ul></div> : null}
                        {playbook.length ? <div className="insight-row"><b>Playbook</b><ul className="insight-list">{playbook.slice(0, 5).map((d) => <li key={d}>{d}</li>)}</ul></div> : null}
                        <div className="insight-row"><b>Working style</b><div className="small muted">Permission: {String(ways.working_style?.autonomy ?? "balanced")} · Orchestration: {ways.working_style?.orchestration ? "ON" : "OFF"} · Handoff synced</div></div>
                      </div>

                      <div className="insight-card insight-wide">
                        <div className="insight-head"><span className="badge badge-green">Engagement</span><span className="small muted mono">AEDi/engagement.json</span></div>
                        <div className="insight-eng-top">
                          <div>
                            <div className="insight-score">{score}<span>/100</span></div>
                            <div className="small muted">{engagement.level || "new"} · streak {engagement.streak_days ?? 0} day(s) · active {engagement.active_days_7d ?? 0}d/7 · {engagement.active_days_30d ?? 0}d/30</div>
                          </div>
                          <div className="insight-bar" aria-hidden="true"><i style={{ width: `${score}%` }} /></div>
                        </div>
                        <div className="insight-stat-grid">
                          <div className="insight-stat"><b>{engagement.chats ?? 0}</b><span>chats</span></div>
                          <div className="insight-stat"><b>{engagement.user_turns ?? 0}</b><span>your turns</span></div>
                          <div className="insight-stat"><b>{engagement.tool_calls ?? 0}</b><span>tool calls</span></div>
                          <div className="insight-stat"><b>{engagement.feedback?.helpful ?? 0}/{engagement.feedback?.not_helpful ?? 0}</b><span>helpful / not</span></div>
                          <div className="insight-stat"><b>{engagement.memories ?? 0}</b><span>memories</span></div>
                          <div className="insight-stat"><b>{engagement.automation?.scheduled ?? 0}</b><span>automations</span></div>
                          <div className="insight-stat"><b>{engagement.aedi_runs?.completed ?? 0}/{engagement.aedi_runs?.total ?? 0}</b><span>AEDi runs</span></div>
                          <div className="insight-stat"><b>{engagement.indexed_chunks ?? 0}</b><span>indexed chunks</span></div>
                        </div>
                        {topics.length ? <div className="insight-row"><b>Top topics</b><div className="row wrap gap-6 mt-4">{topics.map((t) => <span className="tag" key={t}>#{t}</span>)}</div></div> : null}
                        {nextActions.length ? <div className="insight-row"><b>Next best actions</b><ul className="insight-list">{nextActions.map((n) => <li key={n}>{n}</li>)}</ul></div> : null}
                      </div>
                    </div>
                  );
                })()}
                <div className="small muted mt-10">Files refreshed in <span className="mono">{mlFolder?.folder || ml?.ml_dir || "ml"}</span>: <span className="mono">profile.json · USER_PROFILE.md · engagement.json · ENGAGEMENT.md · ways.json · WAYS.md · vectors.jsonl · vectors.json · memories.json · frames/ · INDEX.json</span>. They power personalisation, RAG memory, cross-PC export/import, automation suggestions and a stripped local dataset for evaluation/fine-tuning.</div>
              </section>

              <section className="card section-card">
                <div className="section-title"><Sparkles size={17} /> Recent learning examples</div>
                <div className="section-desc">Stripped excerpts stored in the learning dataset. Use this to check what AEDi learned from your feedback.</div>
                {!ml || ml.recent_examples.length === 0 ? <div className="small muted">No feedback yet. In Chat, press <b>Helpful</b> or <b>Not helpful</b> under any assistant reply.</div> : (
                  <div className="col gap-10">
                    {ml.recent_examples.map((ex) => (
                      <div className="card card-pad" key={ex.id} style={{ boxShadow: "none" }}>
                        <div className="row wrap gap-8 mb-8"><span className={cls("badge", ex.rating === "up" ? "badge-green" : "badge-red")}>{ex.rating === "up" ? <><ShieldCheck size={11} /> Helpful</> : <>Not helpful</>}</span><span className="small muted">{relativeTime(ex.timestamp)}</span>{ex.cited_paths.slice(0, 4).map((p) => <span key={p} className="tag">{p}</span>)}</div>
                        <div className="small strong">Q: {ex.prompt}</div>
                        <div className="small muted mt-4" style={{ lineHeight: 1.55 }}>A: {ex.answer}</div>
                        {ex.note ? <div className="small mt-4" style={{ color: "var(--ink-2)" }}><b>Correction note:</b> {ex.note}</div> : null}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {tab === "runs" ? (
            state.runs.length === 0 ? (
              <EmptyState icon={<Clock size={22} />} title="No AEDi runs yet">
                Open a workspace and press <b>Run review</b>, <b>Debug pass</b> or <b>Enrich folder</b>. Each run shows its sub-agents, model, duration and findings here and in the folder's .ionity.ai note.
              </EmptyState>
            ) : (
              <div className="col gap-12">
                {state.runs.map((run: AediRun) => (
                  <article key={run.id} className="card card-pad run-card">
                    <div className="run-card-main">
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="row wrap gap-8">
                          <span className="card-title" style={{ fontSize: 14.5 }}>{run.title}</span>
                          <span className={cls("badge", run.status === "done" ? "badge-green" : "badge-red")}>{run.status === "done" ? "Completed" : "Failed"}</span>
                          <span className="badge badge-violet">{run.kind}</span>
                        </div>
                        <p className="small muted run-card-summary">{run.summary}</p>
                        <div className="row wrap gap-8 mt-8">
                          {run.agents_used.map((a) => <span key={a} className="tag">{a}</span>)}
                          <span className="tag">{run.model_used}</span>
                          <span className="tag">{formatDuration(run.duration_ms)}</span>
                          <span className="tag">{relativeTime(run.created_at)}</span>
                        </div>
                      </div>
                      <button type="button" className="run-report-link" onClick={() => setReportRun(run)} title="Open the full AEDi report">
                        View report <ChevronRight size={14} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : null}
        </>
      ) : null}

      {reportRun ? (
        <Modal
          title={reportRun.title}
          subtitle={`${reportRun.kind} · ${reportRun.status === "done" ? "Completed" : "Failed"} · ${formatDuration(reportRun.duration_ms)} · ${relativeTime(reportRun.created_at)}`}
          icon={<BrainCircuit size={18} />}
          size="xl"
          onClose={() => setReportRun(null)}
          footer={
            <>
              <span className="small muted grow" style={{ textAlign: "left" }}>{reportRun.model_used}</span>
              <button type="button" className="btn btn-secondary" onClick={() => setReportRun(null)}>Close</button>
            </>
          }
        >
          <div className="run-report-body">
            <div className="row wrap gap-6 mb-12">
              {reportRun.agents_used.map((a) => <span key={a} className="tag">{a}</span>)}
              <span className="tag">{reportRun.model_used}</span>
              <span className="tag">{formatDuration(reportRun.duration_ms)}</span>
            </div>
            {reportRun.error ? <div className="banner warn mb-12"><CircleAlert size={15} /><span>{reportRun.error}</span></div> : null}
            <div className="legal-md run-report-md"><Markdown content={reportRun.details || reportRun.summary} /></div>
            {reportRun.workspace_path ? <div className="small muted mt-12">Workspace: <span className="mono">{reportRun.workspace_path}</span></div> : null}
          </div>
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title={editing === "new" ? "Add a sub-agent" : `Edit ${editing.name}`}
          subtitle="Sub-agents run under AEDi with their own instructions. Model calls count against AEDi's hourly budget."
          icon={<Bot size={18} />}
          size="lg"
          onClose={() => setEditing(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" form="subagent-form" className="btn btn-primary" disabled={savingAgent || !fName.trim() || !fPrompt.trim()}>
                {savingAgent ? <span className="spinner" /> : <Bot size={15} />} Save sub-agent
              </button>
            </>
          }
        >
          <form id="subagent-form" className="col gap-12" onSubmit={saveAgent}>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="sa-name">Name</label>
                <input id="sa-name" className="input" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="e.g. Performance reviewer" autoFocus disabled={savingAgent} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sa-trigger">Runs during</label>
                <select id="sa-trigger" className="select" value={fTrigger} onChange={(e) => setFTrigger(e.target.value)} disabled={savingAgent}>
                  {TRIGGERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>
              <div className="field span-2">
                <label className="field-label" htmlFor="sa-desc">Short description</label>
                <input id="sa-desc" className="input" value={fDesc} onChange={(e) => setFDesc(e.target.value)} placeholder="What this sub-agent is responsible for" disabled={savingAgent} />
              </div>
              <div className="field span-2">
                <label className="field-label" htmlFor="sa-prompt">Instructions (system prompt)</label>
                <textarea id="sa-prompt" className="textarea mono" rows={8} value={fPrompt} onChange={(e) => setFPrompt(e.target.value)} placeholder="You are the Performance Reviewer under AEDi. Inspect the supplied files for…" disabled={savingAgent} />
              </div>
            </div>
            <div className="toggle-row" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
              <div><div className="tr-title">Inherit AEDi's model</div><div className="tr-desc">Recommended. Turn off to give this sub-agent its own provider and model.</div></div>
              <Toggle checked={fInherit} onChange={setFInherit} label="Inherit AEDi model" />
            </div>
            {!fInherit ? (
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="sa-conn">Provider connection</label>
                  <select id="sa-conn" className="select" value={fConn} onChange={(e) => { setFConn(e.target.value); setFModel(""); }}>
                    <option value="">Choose…</option>
                    {(hub?.connections ?? []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="sa-model">Model</label>
                  <select id="sa-model" className="select" value={fModel} onChange={(e) => setFModel(e.target.value)} disabled={!fConn}>
                    <option value="">Choose…</option>
                    {selectedConnModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </div>
              </div>
            ) : null}
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
