import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import {
  CircleAlert,
  Cloud,
  Download,
  Eye,
  FolderOpen,
  Globe2,
  HardDrive,
  Info,
  Palette,
  RefreshCw,
  Scale,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, ViewId } from "../lib/types";
import { formatDate } from "../lib/format";
import { clearPointerGlare, trackPointerGlare } from "../lib/pointer";
import { CopyButton, Spinner, Toggle, useToast } from "./ui";
import { VaultPrivacy } from "./VaultPrivacy";
import { CloudBackupPanel } from "./CloudBackup";
import { NestPanel } from "./NestPanel";

type SettingsTab = "general" | "vault" | "nest" | "cloud";

export function SettingsHub({
  bootstrap,
  dashboard,
  onRefresh,
  onOpenLegal,
  onLock,
  onNavigate,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  onOpenLegal: (docId?: string) => void;
  onLock: () => void;
  onNavigate: (view: ViewId) => void;
}) {
  const [tab, setTab] = useState<SettingsTab>("general");
  return (
    <div className="fade-in">
      <div className="hub-topbar">
        <div className="hub-tabs glare-tabs" data-guide="settings-tabs" onPointerMove={trackPointerGlare} onPointerLeave={clearPointerGlare}>
          <button type="button" className={tab === "general" ? "active" : ""} onClick={() => setTab("general")}><Settings2 size={14} /> General &amp; storage</button>
          <button type="button" className={tab === "nest" ? "active" : ""} onClick={() => setTab("nest")}><HardDrive size={14} /> AI Nest &amp; training</button>
          <button type="button" className={tab === "vault" ? "active" : ""} onClick={() => setTab("vault")}><ShieldCheck size={14} /> Vault &amp; privacy</button>
          <button type="button" className={tab === "cloud" ? "active" : ""} onClick={() => setTab("cloud")}><Cloud size={14} /> Google &amp; cloud backup</button>
        </div>
      </div>
      {tab === "general" ? (
        <GeneralSettings bootstrap={bootstrap} dashboard={dashboard} onRefresh={onRefresh} onOpenLegal={onOpenLegal} />
      ) : tab === "nest" ? (
        <NestPanel bootstrap={bootstrap} onRefresh={onRefresh} />
      ) : tab === "vault" ? (
        <VaultPrivacy bootstrap={bootstrap} dashboard={dashboard} onRefresh={onRefresh} onLock={onLock} onNavigate={onNavigate} />
      ) : (
        <CloudBackupPanel bootstrap={bootstrap} onRefresh={onRefresh} />
      )}
    </div>
  );
}

function GeneralSettings({
  bootstrap,
  dashboard,
  onRefresh,
  onOpenLegal,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  onRefresh: () => Promise<void>;
  onOpenLegal: (docId?: string) => void;
}) {
  const toast = useToast();
  const settings = bootstrap.settings;
  const noNetwork = !!settings.no_network_mode;
  const engine = dashboard.engine;
  const [prefBusy, setPrefBusy] = useState<string | null>(null);
  const [dirBusy, setDirBusy] = useState(false);
  const [engineBusy, setEngineBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const sep = bootstrap.data_dir.includes("\\") ? "\\" : "/";
  const defaultDir = `${bootstrap.data_dir}${sep}downloads`;
  const effectiveDir = settings.download_dir || defaultDir;

  const updatePref = async (key: string, patch: Record<string, unknown>, message?: string) => {
    setPrefBusy(key);
    try {
      await api.updatePreferences(patch);
      await onRefresh();
      if (message) toast("success", message);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPrefBusy(null);
    }
  };

  const chooseDownloadDir = async () => {
    try {
      const picked = await open({ title: "Choose Fusion's downloads & cache folder", directory: true, multiple: false, defaultPath: effectiveDir });
      if (typeof picked !== "string" || !picked) return;
      setDirBusy(true);
      await api.setDownloadDir(picked);
      await onRefresh();
      toast("success", "Download folder updated. Connectors were disconnected so the next connect uses the new cache.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDirBusy(false);
    }
  };

  const resetDownloadDir = async () => {
    setDirBusy(true);
    try {
      await api.setDownloadDir(null);
      await onRefresh();
      toast("success", "Download folder reset to the default inside Fusion's app data.");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDirBusy(false);
    }
  };

  const syncConfig = async () => {
    setSyncBusy(true);
    try {
      const path = await api.syncOpencodeConfig();
      toast("success", `OpenCode config written to ${path}`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSyncBusy(false);
    }
  };

  const chooseEngine = async () => {
    try {
      const picked = await open({ title: "Choose an OpenCode executable", multiple: false, filters: [{ name: "Executable", extensions: ["exe"] }] });
      if (typeof picked !== "string") return;
      setEngineBusy(true);
      const info = await api.setOpencodePath(picked);
      await onRefresh();
      toast(info.available ? "success" : "error", info.available ? `OpenCode engine set: ${info.version}` : `Engine selected but not responding: ${info.note}`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setEngineBusy(false);
    }
  };

  const useBundled = async () => {
    setEngineBusy(true);
    try {
      const info = await api.setOpencodePath(null);
      await onRefresh();
      toast(info.available ? "success" : "error", info.available ? `Using bundled engine: ${info.version}` : info.note);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setEngineBusy(false);
    }
  };

  useEffect(() => { setPrefBusy(null); }, [bootstrap]);

  return (
    <div className="page narrow fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Settings2 size={13} /> Settings</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Simple choices, accurate defaults</h1>
          <p className="page-sub">Appearance, downloads, automation and the bundled OpenCode engine. AI providers and MCP connectors now live in Connections; AEDi's agents and runs live in AEDi.</p>
        </div>
      </div>

      <div className="settings-stack">
        <section className="card section-card">
          <div className="section-title"><Palette size={17} /> Appearance</div>
          <div className="section-desc">Choose how Ionity Fusion looks on this PC.</div>
          <div className="row wrap gap-12">
            <div className="segmented">
              {(["light", "dark", "system"] as const).map((option) => (
                <button key={option} type="button" className={settings.theme === option ? "active" : ""} onClick={() => void updatePref("theme", { theme: option })} disabled={prefBusy === "theme"}>
                  {option === "light" ? "Light" : option === "dark" ? "Dark" : "Follow Windows"}
                </button>
              ))}
            </div>
            <span className="small muted">Light is the default — calm and document-friendly.</span>
          </div>
        </section>

        <section className="card section-card">
          <div className="row-between mb-8">
            <div className="section-title"><Download size={17} /> Download folder</div>
            <span className="badge">{settings.download_dir ? "Custom folder" : "Default"}</span>
          </div>
          <div className="section-desc" style={{ marginBottom: 12 }}>Fusion-managed downloads live here: connector package caches (npm/npx and uv), vault exports and AEDi run artifacts. Changing it disconnects running MCP connectors so their next start uses the new cache. Local model weights stay in Ollama/LM Studio's own folders.</div>
          <div className="location-card" style={{ marginTop: 0 }}>
            <div className="location-pin"><FolderOpen size={17} /></div>
            <div className="grow">
              <div className="strong mono" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{effectiveDir}</div>
              <div className="small muted mt-4">{settings.download_dir ? "Custom download folder" : "Default: inside Fusion's app data folder"}</div>
            </div>
            <CopyButton value={effectiveDir} />
          </div>
          <div className="row wrap gap-8 mt-12">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void chooseDownloadDir()} disabled={dirBusy}>
              {dirBusy ? <span className="spinner" /> : <FolderOpen size={14} />} Choose folder…
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPath(effectiveDir).catch((e) => toast("error", String(e)))}><FolderOpen size={14} /> Open folder</button>
            {settings.download_dir ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void resetDownloadDir()} disabled={dirBusy}>Reset to default</button> : null}
          </div>
        </section>

        <section className="card section-card">
          <div className="section-title"><SlidersHorizontal size={17} /> Workspace &amp; safety</div>
          <div className="section-desc">Core behaviour for folders and the agent. AEDi's own automation switches and hourly budget are under AEDi → Automation.</div>
          <div className="toggle-row">
            <div>
              <div className="tr-title">Autopilot — set up AI automatically <span className="badge badge-blue" style={{ marginLeft: 6 }}>Recommended</span></div>
              <div className="tr-desc">On unlock, Fusion imports detected environment API keys into your encrypted vault and, if no Main AI is assigned, automatically picks the best OpenCode account, environment key or local runtime on this PC. No clicking Quick Scan or choosing models by hand.</div>
            </div>
            <Toggle checked={settings.autopilot} onChange={(v) => void updatePref("autopilot", { autopilot: v }, v ? "Autopilot is on - Fusion will configure AI automatically." : "Autopilot is off.")} disabled={prefBusy === "autopilot" || noNetwork} label="Autopilot automatic AI setup" />
          </div>
          <div className="toggle-row">
            <div><div className="tr-title">Auto-index folders when opened</div><div className="tr-desc">Index text files and refresh the folder notes after you open a folder. Turn off to index only on demand.</div></div>
            <Toggle checked={settings.auto_index} onChange={(v) => void updatePref("auto_index", { auto_index: v })} disabled={prefBusy === "auto_index"} label="Auto-index folders when opened" />
          </div>
          <div className="toggle-row">
            <div><div className="tr-title">Write a .ionity.ai note in every indexed folder</div><div className="tr-desc">Every folder gets its own append-only memory. When off, only the workspace root gets a note.</div></div>
            <Toggle checked={settings.notes_per_folder} onChange={(v) => void updatePref("notes_per_folder", { notes_per_folder: v })} disabled={prefBusy === "notes_per_folder"} label="Per-folder notes" />
          </div>
          <div className="toggle-row">
            <div><div className="tr-title">Auto-connect MCP connectors on unlock</div><div className="tr-desc">Reconnects enabled connectors when the vault unlocks so AEDi and OpenCode have their tools ready.</div></div>
            <Toggle checked={settings.auto_connect_mcp} onChange={(v) => void updatePref("auto_connect_mcp", { auto_connect_mcp: v })} disabled={prefBusy === "auto_connect_mcp" || noNetwork} label="Auto-connect MCP connectors" />
          </div>
          <div className="toggle-row">
            <div>
              <div className="tr-title">Let the OpenCode agent auto-approve tools <span className="badge badge-amber" style={{ marginLeft: 6 }}>Use with care</span></div>
              <div className="tr-desc">Passes <span className="mono">--auto</span> to workspace agent runs. Off by default; enable only in folders you trust with connectors you have reviewed.</div>
            </div>
            <Toggle checked={settings.agent_permission_mode === "speedy"} onChange={(v) => void updatePref("agent_perm", { agent_permission_mode: v ? "speedy" : "balanced" }, v ? "Speedy mode enabled — agent tools auto-approve." : "Balanced mode enabled — Fusion asks before tool-using agent runs.")} disabled={prefBusy === "agent_perm"} label="Speedy mode for agent tools" />
          </div>
          <div className="toggle-row">
            <div>
              <div className="tr-title">Let Main AI delegate workloads to the Agent (secondary AI)</div>
              <div className="tr-desc">When Answer mode receives a hands-on request (create, build, fix, run, edit, test…), Main AI hands it to the Agent using the AEDi/secondary role model and reports what was done. Information questions stay read-only with Main AI.</div>
            </div>
            <Toggle checked={settings.auto_delegate} onChange={(v) => void updatePref("auto_delegate", { auto_delegate: v })} disabled={prefBusy === "auto_delegate"} label="Main AI delegation to Agent" />
          </div>
          {settings.agent_permission_mode === "speedy" ? <div className="banner warn mt-12"><CircleAlert size={15} /><span><b>Speedy mode is on.</b> Agent runs auto-approve tools and roads without asking. Switch to Balanced or Strict in AEDi → Automation for critical-action prompts.</span></div> : null}
        </section>

        <section className="card section-card">
          <div className="row-between mb-8">
            <div className="section-title"><Eye size={17} /> AEDi Sight - optional local OCR</div>
            <span className={settings.aedi_sight_enabled ? "badge badge-green" : "badge"}>{settings.aedi_sight_enabled ? "On" : "Off - default"}</span>
          </div>
          <div className="section-desc">Small built-in OCR engine (Tesseract WASM, English, ~18 MB, bundled - no big vision model). When on, pasted or attached images are read locally on this PC and the extracted text is passed to the AI as supporting evidence. Off by default; nothing leaves the device.</div>
          <div className="toggle-row">
            <div>
              <div className="tr-title">Enable AEDi Sight OCR for attached images</div>
              <div className="tr-desc">Runs entirely on this PC. Images stay local; only the extracted text (along with the image attachment you already chose to send) is given to your selected AI. OCR can make mistakes - verify important text.</div>
            </div>
            <Toggle checked={settings.aedi_sight_enabled} onChange={(v) => void updatePref("aedi_sight", { aedi_sight_enabled: v }, v ? "AEDi Sight OCR is on - attached images are read locally to guide the AI." : "AEDi Sight OCR is off.")} disabled={prefBusy === "aedi_sight"} label="AEDi Sight local OCR" />
          </div>
        </section>

        <section className="card section-card">
          <div className="row-between mb-8">
            <div className="section-title"><ShieldCheck size={17} /> Guardrails - WIPO &amp; GDPR/POPIA compliant</div>
            <span className="badge badge-green">Always on</span>
          </div>
          <div className="section-desc">Built into every Main AI, AEDi and Agent prompt, and applied by default across Chat, memory and automation.</div>
          <div className="col gap-8">
            <div className="info-tile"><Scale size={15} /><span><b>WIPO &amp; intellectual property.</b> Copyright, related rights, trademarks and trade secrets are respected. No reproduction or distribution of protected works beyond fair quotation or your own licensed material; author attribution, licence notices and rights-management information are preserved - watermarks or provenance are never stripped.</span></div>
            <div className="info-tile"><ShieldCheck size={15} /><span><b>GDPR &amp; POPIA privacy by design.</b> Data minimisation, purpose limitation, consent, accuracy, storage limitation and security. Personal and special-category data stays on this PC in the encrypted vault/AEDi folder; secrets and PII are redacted from outputs, memories and logs unless you explicitly need them locally.</span></div>
            <div className="info-tile"><Globe2 size={15} /><span><b>Your data-subject rights.</b> Inspect, export, correct or erase memories in Workspace → Memory &amp; RAG; export or back up the vault from Vault &amp; privacy. Consequential legal, financial, security or destructive actions require human confirmation.</span></div>
          </div>
        </section>

        <section className="card section-card">
          <div className="card-head">
            <div>
              <div className="section-title"><Terminal size={17} /> OpenCode engine</div>
              <div className="section-desc" style={{ marginBottom: 0 }}>Bundled engine used for workspace Agent mode, MCP tool execution and OpenCode connected-account models. Sync writes the config used by agent runs.</div>
            </div>
            <span className={engine.available ? "badge badge-green" : "badge badge-red"}><span className={engine.available ? "status-dot green" : "status-dot red"} /> {engine.available ? "Ready" : "Unavailable"}</span>
          </div>
          <div className="kv-grid mb-12">
            <div className="kv"><span className="k">Version</span><span className="v mono" style={{ fontSize: 12 }}>{engine.version || "—"}</span></div>
            <div className="kv"><span className="k">Source</span><span className="v">{engine.source === "bundled" ? "Bundled with Ionity Fusion" : engine.source === "configured" ? "Custom path" : engine.source === "PATH" ? "Found on PATH" : "Not found"}</span></div>
            <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">Executable</span><span className="v mono" style={{ fontSize: 11.5 }}>{engine.path || engine.bundled_path}</span></div>
            <div className="kv" style={{ gridColumn: "1 / -1" }}><span className="k">Synced OpenCode config</span><span className="v mono" style={{ fontSize: 11.5 }}>{engine.synced_config_path || "—"}</span></div>
          </div>
          <div className="row wrap gap-8">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void syncConfig()} disabled={syncBusy}>{syncBusy ? <span className="spinner" /> : <RefreshCw size={14} />} Sync config now</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void chooseEngine()} disabled={engineBusy}>{engineBusy ? <span className="spinner" /> : <FolderOpen size={14} />} Choose executable…</button>
            {settings.opencode_path ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void useBundled()} disabled={engineBusy}>Use bundled engine</button> : null}
          </div>
          <div className="banner info mt-12"><Info size={15} /><span>Agent runs use <span className="mono">opencode run --standalone</span> in the active workspace with Fusion skills and enabled MCP connectors injected.</span></div>
        </section>

        <section className="card section-card">
          <div className="section-title"><HardDrive size={17} /> Data, legal &amp; about</div>
          <div className="section-desc">Where Fusion keeps files, the legal pack you accepted and how to reach Ionity.</div>
          <div className="kv-grid mb-12">
            <div className="kv" style={{ gridColumn: "1 / -1" }}>
              <span className="k">App data folder</span>
              <span className="v row gap-6"><span className="mono" style={{ fontSize: 11.5 }}>{bootstrap.data_dir}</span><CopyButton value={bootstrap.data_dir} /></span>
            </div>
            <div className="kv"><span className="k">App version</span><span className="v">Ionity Fusion {bootstrap.app_version}</span></div>
            <div className="kv"><span className="k">Legal pack</span><span className="v">{bootstrap.legal_version} · accepted {settings.legal_accepted_at ? formatDate(settings.legal_accepted_at) : "—"}</span></div>
            <div className="kv"><span className="k">OpenCode engine</span><span className="v">{engine.version || "not available"}</span></div>
            <div className="kv"><span className="k">Licences</span><span className="v">Code MIT · Policy 986 AED · Licence AED 900</span></div>
          </div>
          <div className="row wrap gap-8">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPath(bootstrap.data_dir).catch((e) => toast("error", String(e)))}><FolderOpen size={14} /> Open data folder</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenLegal("ionity-index")}><Globe2 size={14} /> Ionity Index sources</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenLegal("summary")}><Scale size={14} /> Open legal pack</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => api.openExternal("https://www.ionity.co.za").catch(() => {})}><Globe2 size={14} /> ionity.co.za</button>
          </div>
          <div className="auth-foot" style={{ marginTop: 16 }}>
            <ShieldCheck size={14} />
            <span>© 2018–2026 Antwerp Designs | Ionity (Pty) Ltd | Ionity Global (Pty) Ltd · Centurion, South Africa · Policy 986 AED · Licence AED 900 · Brand facts via index.ionity.co.za</span>
          </div>
        </section>
      </div>
    </div>
  );
}
