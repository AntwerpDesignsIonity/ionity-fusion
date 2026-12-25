import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Bug,
  CircleAlert,
  FileWarning,
  FolderLock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import type { DropzoneReport, DropzoneTestResult } from "../lib/types";
import { cls, formatBytes, truncate } from "../lib/format";
import { Spinner, useToast } from "./ui";

function newRunId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `dz-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  }
}

export function DropzonePage() {
  const toast = useToast();
  const [dropActive, setDropActive] = useState(false);
  const [filePath, setFilePath] = useState("");
  const [inspectBusy, setInspectBusy] = useState(false);
  const [report, setReport] = useState<DropzoneReport | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [activeTestId, setActiveTestId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<DropzoneTestResult | null>(null);
  const [timeoutSecs, setTimeoutSecs] = useState(8);

  const inspect = async (path: string) => {
    const target = path.trim();
    if (!target) return;
    setInspectBusy(true);
    try {
      const res = await api.dropzoneInspect(target);
      setReport(res);
      setTestResult(null);
      toast(res.verdict === "Clean" ? "success" : "error", `${res.name}: ${res.verdict} · risk ${res.risk_score}/100`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setInspectBusy(false);
    }
  };

  const runScript = async () => {
    if (!filePath.trim() || testBusy) return;
    const id = newRunId();
    setActiveTestId(id);
    setTestBusy(true);
    setTestResult(null);
    setReport((prev) => prev ?? null);
    try {
      if (!report || report.path !== filePath.trim()) {
        const rep = await api.dropzoneInspect(filePath.trim());
        setReport(rep);
      }
      const res = await api.dropzoneTestScript(filePath.trim(), timeoutSecs, id);
      setTestResult(res);
      toast(res.timed_out || res.stopped ? "info" : "success", `Isolated test finished in ${res.duration_ms} ms (${res.interpreter})`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setTestBusy(false);
      setActiveTestId(null);
    }
  };

  const stopTest = async () => {
    if (!activeTestId) return;
    await api.dropzoneStopTest(activeTestId).catch(() => {});
    toast("info", "Stop signal sent — isolated process terminated.");
  };

  const pickFile = async () => {
    const picked = await open({ title: "Select a script or file for the isolated Dropzone", multiple: false });
    if (typeof picked === "string" && picked) {
      setFilePath(picked);
      await inspect(picked);
    }
  };

  // Native drag-and-drop straight into Dropzone.
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | null = null;
    let mounted = true;
    getCurrentWindow()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const p = event.payload;
        if (p.type === "enter" || p.type === "over") setDropActive(true);
        else if (p.type === "leave") setDropActive(false);
        else if (p.type === "drop") {
          setDropActive(false);
          const first = (p.paths ?? []).find(Boolean);
          if (first) {
            setFilePath(first);
            void inspect(first);
          }
        }
      })
      .then((fn) => { if (mounted) unlisten = fn; else fn(); })
      .catch(() => {});
    return () => { mounted = false; if (unlisten) unlisten(); };
  }, []);

  const verdictColor = report?.verdict === "Malicious" ? "badge-red" : report?.verdict === "Suspicious" ? "badge-amber" : "badge-green";

  return (
    <div className={cls("page fade-in", dropActive && "drop-target-active")}>
      {dropActive ? (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <span className="head-ico"><Upload size={14} /></span>
            <b>Drop file into the isolated Dropzone</b>
            <span>Quarantined in a hashed deep folder — never executed in your workspace.</span>
          </div>
        </div>
      ) : null}

      <div className="page-head">
        <div>
          <div className="eyebrow"><ShieldAlert size={13} /> Dropzone · Script Testing · Malware &amp; Virus Isolation</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Safe isolated sandbox for untrusted files</h1>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void pickFile()}><Upload size={13} /> Choose / drop file</button>
        </div>
      </div>

      <div className="card card-pad col gap-10 mb-16">
        <div className="row wrap gap-8" style={{ alignItems: "center" }}>
          <input
            className="input mono grow"
            style={{ minWidth: 280, fontSize: 12 }}
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            placeholder="Drop a file anywhere here, or paste a full path (script, archive, executable, HTML)…"
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void inspect(filePath)} disabled={inspectBusy || !filePath.trim()}>
            {inspectBusy ? <Spinner /> : <Bug size={13} />} Inspect security
          </button>
          <label className="row gap-6 small muted" style={{ alignItems: "center" }}>
            Timeout
            <select className="select" style={{ width: 74, padding: "5px 7px", fontSize: 11.5 }} value={timeoutSecs} onChange={(e) => setTimeoutSecs(Number(e.target.value))}>
              {[3, 5, 8, 15, 30].map((s) => <option key={s} value={s}>{s}s</option>)}
            </select>
          </label>
          {testBusy ? (
            <button type="button" className="btn btn-sm" style={{ background: "var(--red)", color: "#fff", borderColor: "transparent" }} onClick={() => void stopTest()}>
              <Square size={12} /> Stop isolated test
            </button>
          ) : (
            <button type="button" className="btn btn-soft btn-sm" onClick={() => void runScript()} disabled={!filePath.trim()}>
              <Play size={13} /> Test script (isolated)
            </button>
          )}
        </div>
        <div className="small muted">
          Scripts are copied into a fresh temporary isolation folder, executed with a scrubbed environment, killed on timeout or Stop, and the isolation folder is deleted afterwards. Archives and binaries are scanned with the Scope forensic engine + malware pattern rules. Dropped files are deep-foldered by SHA-256 under <span className="mono">dropzone/quarantine/aa/bb/&lt;sha&gt;</span> with a Firebase-style deep mirror at <span className="mono">dropzone/firebase/deep/aa/bb/&lt;sha&gt;.json</span>.
        </div>
      </div>

      {report ? (
        <div className="col gap-12">
          <div className="fusion-relations">
            <div className="card relation-node rn-emerald" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><ShieldCheck size={13} /></span><span className="rn-label">Verdict</span></div>
              <div className="rn-value" style={{ fontSize: 19 }}>{report.verdict}</div>
              <div className="rn-meta">{report.findings.length} finding{report.findings.length === 1 ? "" : "s"} · {report.kind}</div>
            </div>
            <div className="card relation-node rn-violet" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><ShieldAlert size={13} /></span><span className="rn-label">Risk Score</span></div>
              <div className="rn-value">{report.risk_score}<span className="rn-unit"> / 100</span></div>
              <div className="rn-meta">{report.scope_format ? `Scope: ${report.scope_format}` : "Pattern + signature engine"}</div>
            </div>
            <div className="card relation-node rn-blue" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><FileWarning size={13} /></span><span className="rn-label">File Fingerprint</span></div>
              <div className="rn-value">{formatBytes(report.size)}</div>
              <div className="rn-meta mono" title={report.sha256}>SHA-256 {report.sha256.slice(0, 16)}…</div>
            </div>
            <div className="card relation-node rn-cyan" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><FolderLock size={13} /></span><span className="rn-label">Deep Folder Isolation</span></div>
              <div className="rn-value" style={{ fontSize: 13 }}>{report.firebase_path.slice(0, 34)}…</div>
              <div className="rn-meta">Quarantined copy isolated from workspace</div>
            </div>
          </div>

          <div className="split-main">
            <div className="card card-pad col gap-8">
              <div className="row-between">
                <div className="card-title"><span className="head-ico"><ShieldAlert size={13} /></span><span className="glare-head">Security &amp; Malware Findings</span></div>
                <span className={cls("badge", verdictColor)}>{report.verdict} · {report.risk_score}/100</span>
              </div>
              {report.findings.length === 0 ? (
                <div className="row gap-8 small muted"><ShieldCheck size={15} color="var(--green)" /> No malicious or suspicious patterns detected in this file.</div>
              ) : (
                report.findings.map((f, idx) => (
                  <div key={idx} className="card" style={{ padding: "9px 11px", background: "var(--surface-2)" }}>
                    <div className="row-between">
                      <b style={{ fontSize: 12.5 }}>{f.title}</b>
                      <span className={cls("badge", f.severity === "critical" || f.severity === "high" ? "badge-red" : f.severity === "medium" ? "badge-amber" : "badge-blue")}>{f.severity} · {f.category}</span>
                    </div>
                    <div className="small muted mt-4">{f.detail}</div>
                    {f.evidence.length ? (
                      <div className="tool-chips mt-4">
                        {f.evidence.map((e, i) => <span key={i} className="tool-chip">{e}</span>)}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            <div className="card card-pad col gap-8">
              <div className="card-title"><span className="head-ico"><FolderLock size={13} /></span><span className="glare-head">Isolation &amp; Quarantine Foldering</span></div>
              <div className="kv-grid">
                <div className="kv"><span className="k">File</span><span className="v mono">{report.name}</span></div>
                <div className="kv"><span className="k">Source</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{report.path}</span></div>
                <div className="kv"><span className="k">SHA-256</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{report.sha256}</span></div>
                <div className="kv"><span className="k">Quarantine dir</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{report.quarantined_path}</span></div>
                <div className="kv"><span className="k">Firebase-style path</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{report.firebase_path}</span></div>
                <div className="kv"><span className="k">Deep mirror JSON</span><span className="v mono" style={{ overflowWrap: "anywhere" }}>{report.firebase_mirror_path}</span></div>
                {report.scope_risk ? <div className="kv"><span className="k">Scope risk</span><span className="v">{report.scope_risk}</span></div> : null}
              </div>
            </div>
          </div>
        </div>
      ) : (
        !inspectBusy && (
          <div className="card card-pad small muted">
            Drop any script, archive or executable above to inspect it safely. Nothing is ever run inside your workspace.
          </div>
        )
      )}

      {testResult ? (
        <div className="card card-pad col gap-8 mt-16">
          <div className="row-between">
            <div className="card-title"><span className="head-ico"><Play size={13} /></span><span className="glare-head">Isolated Script Test Output</span></div>
            <div className="row gap-6">
              <span className="badge badge-blue">{testResult.interpreter}</span>
              <span className={cls("badge", testResult.timed_out || testResult.stopped ? "badge-amber" : testResult.exit_code === 0 ? "badge-green" : "badge-red")}>
                {testResult.stopped ? "Stopped" : testResult.timed_out ? "Timed out" : `Exit ${testResult.exit_code ?? "?"}`}
              </span>
              <span className="badge">{testResult.duration_ms} ms</span>
            </div>
          </div>
          <div className="small muted mono">Isolation directory (deleted after test): {testResult.isolated_dir}</div>
          <div className="grid-2">
            <div>
              <div className="card-sub mb-4">stdout</div>
              <pre className="preview-pre" style={{ maxHeight: 200 }}>{testResult.stdout || "(no output)"}</pre>
            </div>
            <div>
              <div className="card-sub mb-4">stderr</div>
              <pre className="preview-pre" style={{ maxHeight: 200 }}>{testResult.stderr || "(no errors)"}</pre>
            </div>
          </div>
        </div>
      ) : null}

      {testBusy ? (
        <div className="card card-pad row muted small mt-16">
          <Spinner /> Running script inside isolated Dropzone (timeout {timeoutSecs}s) — press Stop to terminate immediately…
        </div>
      ) : null}

      {inspectBusy ? (
        <div className="card card-pad row muted small mt-16">
          <Spinner /> Scanning file with malware signatures, Scope forensic engine and deep-folder quarantine…
        </div>
      ) : null}
    </div>
  );
}
