import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, Cloud, Eye, FolderOpen, FolderTree, PlayCircle, Plug, ShieldCheck, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, Dashboard, ViewId } from "../lib/types";
import { Toggle, useToast } from "./ui";
import { cls } from "../lib/format";

/** Friendly post-gate setup helper: workspace folder, AI connection, optional AEDi Sight OCR,
 *  optional Google sign-in / backup, with always-on WIPO + GDPR guardrails. */
export function SetupAssistant({
  bootstrap,
  dashboard,
  profileName,
  onClose,
  onOpenFolder,
  onRefresh,
  onNavigate,
  onStartTour,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  profileName: string;
  onClose: () => void;
  onOpenFolder: () => void;
  onRefresh: () => Promise<void>;
  onNavigate: (view: ViewId) => void;
  onStartTour: () => void;
}) {
  const toast = useToast();
  const [sightBusy, setSightBusy] = useState(false);
  const [nestBusy, setNestBusy] = useState(false);
  const [error, setError] = useState("");
  const sightOn = !!bootstrap.settings.aedi_sight_enabled;
  const workspace = dashboard.workspace;

  const chooseNest = async () => {
    try {
      const picked = await open({ title: "Where should Fusion NEST AI files (RAG, ML, vectors, relations)?", directory: true, multiple: false });
      if (typeof picked !== "string" || !picked) return;
      setNestBusy(true);
      await api.nestSetDir(picked);
      await onRefresh();
      toast("success", "AI Nest folder updated and RAG/ML nested there.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setNestBusy(false);
    }
  };

  const toggleSight = async (next: boolean) => {
    setSightBusy(true);
    setError("");
    try {
      await api.updatePreferences({ aedi_sight_enabled: next });
      await onRefresh();
      toast("success", next ? "AEDi Sight local OCR is on." : "AEDi Sight OCR is off.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSightBusy(false);
    }
  };

  return (
    <div className="setup-overlay" role="dialog" aria-modal="true" aria-label="Setup assistant">
      <div className="setup-card">
        <div className="setup-head">
          <div>
            <div className="eyebrow"><Sparkles size={13} /> Setup assistant</div>
            <h1>Hi {profileName || "there"} — let&apos;s get you set up.</h1>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close setup assistant"><X size={16} /></button>
        </div>

        {error ? <div className="banner error mb-12">{error}</div> : null}

        <div className="setup-steps" data-guide="setup-steps">
          <div className={cls("setup-step", workspace && "done")} title={workspace ? `Workspace ready: ${workspace.name} — AEDi indexes it and keeps local folder memory.` : "Choose the folder you want AEDi to work in. It gets a local .ionity.ai memory and an AEDi/ folder; nothing leaves this PC."}>
            <div className="setup-step-icon"><FolderOpen size={17} /></div>
            <div className="grow"><b>1 &middot; Choose your project folder</b></div>
            {workspace ? <span className="badge badge-green"><Check size={11} /> Ready</span> : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenFolder}>Choose folder</button>
            )}
          </div>

          <div className={cls("setup-step", bootstrap.has_api_key && "done")} title={bootstrap.has_api_key ? `Main AI is connected with ${bootstrap.settings.provider.model || bootstrap.settings.provider.style}.` : "Autopilot checks OpenCode accounts, environment keys and local runtimes automatically. You can also connect a provider or local model yourself."}>
            <div className="setup-step-icon"><Plug size={17} /></div>
            <div className="grow"><b>2 &middot; Connect an AI provider</b></div>
            {bootstrap.has_api_key ? <span className="badge badge-green"><Check size={11} /> Ready</span> : (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onNavigate("connectors"); onClose(); }}>Open Connections</button>
            )}
          </div>

          <div className="setup-step" title="Small built-in OCR (~18 MB, English) that reads attached images locally on this PC and guides the AI. Nothing is uploaded.">
            <div className="setup-step-icon"><Eye size={17} /></div>
            <div className="grow"><b>3 &middot; AEDi Sight OCR <span className="badge" style={{ marginLeft: 6 }}>optional · off by default</span></b></div>
            <Toggle checked={sightOn} onChange={(v) => void toggleSight(v)} disabled={sightBusy} label="Toggle AEDi Sight OCR" />
          </div>

          <div className="setup-step" title="Sign in with Google to remember your profile across devices and back up the encrypted vault to your Firebase Spark project.">
            <div className="setup-step-icon"><Cloud size={17} /></div>
            <div className="grow"><b>4 &middot; Google sign-in &amp; encrypted backup <span className="badge" style={{ marginLeft: 6 }}>optional</span></b></div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onNavigate("settings"); onClose(); }} title="Opens Settings, Google & cloud backup. The floating Back button returns you here.">Google &amp; cloud</button>
          </div>

          <div className="setup-step" title="Pick where Fusion NESTS the AI side: RAG vectors, ML model/dataset, relations, telemetry, presets and documents. Default is .Ionity Fusion/AEDi/<device>/<workspace>/… next to your project. Human folders stay structured as you made them.">
            <div className="setup-step-icon"><FolderTree size={17} /></div>
            <div className="grow"><b>5 &middot; Nest AI files <span className="badge" style={{ marginLeft: 6 }}>RAG · ML</span></b></div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void chooseNest()} disabled={nestBusy} title={bootstrap.settings.nest_dir || "Default .Ionity Fusion/AEDi"}>
              {nestBusy ? <span className="spinner" /> : null} Choose nest
            </button>
          </div>

          <div className="setup-step done" title="WIPO + GDPR/POPIA guardrails are always on. Vault, memories, folder notes and AEDi/ folder stay encrypted or local on this PC.">
            <div className="setup-step-icon"><ShieldCheck size={17} /></div>
            <div className="grow"><b>6 &middot; Privacy &amp; guardrails</b></div>
            <span className="badge badge-green"><Check size={11} /> Active</span>
          </div>
        </div>

        <div className="setup-foot">
          <button type="button" className="btn btn-secondary" onClick={onStartTour} title="Close this card and show an on-screen clicker that walks through every page">
            <PlayCircle size={15} /> Guide me on screen
          </button>
          <span className="small muted">The floating Help button stays available on every page.</span>
          <span className="grow" />
          <button type="button" className="btn btn-primary" onClick={onClose} title={`Profile ${profileName} is saved locally on this PC.`}>Finish</button>
        </div>
      </div>
    </div>
  );
}
