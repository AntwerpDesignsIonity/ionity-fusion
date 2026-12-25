import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  Binary,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FileCode2,
  FileSearch,
  GitCompare,
  KeyRound,
  Layers,
  Network,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import type { Dashboard, ScopeAnalysis, ScopeDiff, ScopeHexLine } from "../lib/types";
import { cls, formatBytes } from "../lib/format";
import { Spinner, useToast } from "./ui";

type ScopeTab = "overview" | "headers" | "strings" | "hex" | "diff" | "blueprint";

export function ScopePage({
  dashboard,
  onAsk,
}: {
  dashboard: Dashboard;
  onAsk: (prompt: string) => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<ScopeTab>("overview");
  const [analysis, setAnalysis] = useState<ScopeAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [strFilter, setStrFilter] = useState("");
  const [iocFilter, setIocFilter] = useState("all");
  const [hexOffset, setHexOffset] = useState(0);
  const [hexLines, setHexLines] = useState<ScopeHexLine[]>([]);
  const [hexBusy, setHexBusy] = useState(false);

  const [diffA, setDiffA] = useState("");
  const [diffB, setDiffB] = useState("");
  const [diffResult, setDiffResult] = useState<ScopeDiff | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const analyzePath = async (filePath: string) => {
    setBusy(true);
    try {
      const res = await api.scopeAnalyzeFile(filePath);
      setAnalysis(res);
      setHexOffset(0);
      setHexLines(res.hex_preview);
      setDiffA((prev) => prev || res.path);
      toast("success", `Analyzed ${res.name} · ${res.format} · Risk ${res.risk_level} (${res.risk_score}/100)`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async () => {
    const picked = await open({
      title: "Select a file, binary, firmware or archive to analyze locally",
      multiple: false,
      directory: false,
      defaultPath: dashboard.workspace?.path,
    });
    if (typeof picked === "string" && picked) {
      await analyzePath(picked);
    }
  };

  // Native drag-and-drop: drop any file straight onto Scope to analyze locally.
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
          if (first) void analyzePath(first);
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (unlisten) unlisten();
    };
  }, []);

  const loadHex = async (nextOffset: number) => {
    if (!analysis) return;
    const clamped = Math.max(0, Math.min(nextOffset, Math.max(0, analysis.size - 16)));
    setHexBusy(true);
    try {
      const lines = await api.scopeHexSlice(analysis.path, clamped, 2048);
      setHexOffset(clamped);
      setHexLines(lines);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setHexBusy(false);
    }
  };

  const runDiff = async () => {
    if (!diffA.trim() || !diffB.trim()) {
      toast("error", "Pick both File A and File B to compare.");
      return;
    }
    setDiffBusy(true);
    try {
      const res = await api.scopeDiffFiles(diffA, diffB);
      setDiffResult(res);
      toast("success", res.identical ? "Files are byte-for-byte identical." : `Diff ready · ${res.changed_percent}% changed.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDiffBusy(false);
    }
  };

  const copyText = (text: string, label = "Copied") => {
    navigator.clipboard.writeText(text).then(() => toast("success", label)).catch(() => {});
  };

  const exportReport = async (kind: "md" | "json") => {
    if (!analysis) return;
    const ext = kind === "md" ? "md" : "json";
    const base = analysis.name.replace(/[^a-z0-9._-]+/gi, "_");
    const content = kind === "md" ? analysis.report_markdown : JSON.stringify(analysis, null, 2);
    try {
      const saved = await api.workspaceCreateFile(`scope-reports/${base}.${ext}`, content);
      toast("success", `Report saved to ${saved}`);
    } catch {
      const dest = await save({ defaultPath: `${base}-scope.${ext}` });
      if (!dest) return;
      toast("info", `Selected ${dest}`);
    }
  };

  const downloadBlueprintSvg = () => {
    const svg = svgRef.current;
    if (!svg || !analysis) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([xml], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${analysis.name}-blueprint.svg`;
    a.click();
    URL.revokeObjectURL(url);
    toast("success", "Blueprint SVG downloaded.");
  };

  const sendToAedi = () => {
    if (!analysis) return;
    const summary = [
      `Review this Scope forensic analysis for \`${analysis.name}\` (${analysis.format}, ${formatBytes(analysis.size)}, SHA-256 ${analysis.sha256.slice(0, 16)}…, entropy ${analysis.entropy.toFixed(2)}/8.0, risk ${analysis.risk_level} ${analysis.risk_score}/100):`,
      analysis.findings.length ? `Findings:\n${analysis.findings.map((f) => `- [${f.severity}] ${f.category}: ${f.title}`).join("\n")}` : "No high-risk findings flagged.",
      analysis.iocs.length ? `Top IoCs:\n${analysis.iocs.slice(0, 10).map((i) => `- ${i.kind}: ${i.value}`).join("\n")}` : "",
      "Give me a concise verdict, explain what this artifact does, and suggest the next forensic checks.",
    ].filter(Boolean).join("\n\n");
    onAsk(summary);
  };

  const filteredIocs = useMemo(() => {
    if (!analysis) return [];
    const q = strFilter.trim().toLowerCase();
    return analysis.iocs.filter((i) => (iocFilter === "all" || i.kind === iocFilter) && (!q || i.value.toLowerCase().includes(q)));
  }, [analysis, strFilter, iocFilter]);

  const filteredStrings = useMemo(() => {
    if (!analysis) return [];
    const q = strFilter.trim().toLowerCase();
    return q ? analysis.strings_sample.filter((s) => s.toLowerCase().includes(q)) : analysis.strings_sample;
  }, [analysis, strFilter]);

  const blueprintNodes = useMemo(() => {
    if (!analysis) return [];
    const nodes: { id: string; kind: string; title: string; sub: string; color: string }[] = [
      { id: "artifact", kind: "FILE / ARTIFACT", title: analysis.name, sub: `${analysis.format} · ${formatBytes(analysis.size)}`, color: "#2563eb" },
    ];
    for (const f of analysis.findings.slice(0, 6)) {
      nodes.push({
        id: f.category,
        kind: f.severity.toUpperCase(),
        title: f.category,
        sub: f.title,
        color: f.severity === "high" ? "#ef4444" : f.severity === "medium" ? "#f59e0b" : "#06b6d4",
      });
    }
    if (analysis.crypto_constants.length) {
      nodes.push({ id: "crypto", kind: "CRYPTO", title: "Crypto Constants", sub: analysis.crypto_constants.slice(0, 2).join(", "), color: "#8b5cf6" });
    }
    if (analysis.iocs.length) {
      nodes.push({ id: "iocs", kind: "NETWORK / IOC", title: `${analysis.iocs.length} Indicators`, sub: analysis.iocs[0].value.slice(0, 34), color: "#10b981" });
    }
    return nodes;
  }, [analysis]);

  return (
    <div className={cls("page fade-in", dropActive && "drop-target-active")}>
      {dropActive ? (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <span className="head-ico"><Crosshair size={14} /></span>
            <b>Drop any file to analyze locally with Scope</b>
            <span>PE, ELF, firmware, APK, ZIP, PDF or binary — stays 100% on this PC.</span>
          </div>
        </div>
      ) : null}

      <div className="page-head">
        <div>
          <div className="eyebrow"><Crosshair size={13} /> Scope · Forensic Software Analysis</div>
          <h1 className="page-title glare-head" style={{ marginTop: 6 }}>Reverse, decode &amp; blueprint locally</h1>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => api.openExternal("https://scope.ionity.co.za").catch(() => {})}>
            <ExternalLink size={13} /> scope.ionity.co.za
          </button>
          {analysis ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportReport("md")}><Download size={13} /> Save MD</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportReport("json")}><FileCode2 size={13} /> Save JSON</button>
              <button type="button" className="btn btn-soft btn-sm" onClick={sendToAedi}><Send size={13} /> Send to AEDi</button>
            </>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void pickFile()} disabled={busy}>
            {busy ? <span className="spinner" /> : <FileSearch size={14} />} {busy ? "Analyzing…" : "Analyze file…"}
          </button>
        </div>
      </div>

      <div className="hub-tabs mb-16" style={{ width: "fit-content" }}>
        <button type="button" className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}><Activity size={13} /> Overview</button>
        <button type="button" className={tab === "headers" ? "active" : ""} onClick={() => setTab("headers")}><Layers size={13} /> Sections &amp; Headers</button>
        <button type="button" className={tab === "strings" ? "active" : ""} onClick={() => setTab("strings")}><Search size={13} /> Strings &amp; IoCs{analysis?.iocs.length ? <span className="badge">{analysis.iocs.length}</span> : null}</button>
        <button type="button" className={tab === "hex" ? "active" : ""} onClick={() => setTab("hex")}><Binary size={13} /> Hex View</button>
        <button type="button" className={tab === "diff" ? "active" : ""} onClick={() => setTab("diff")}><GitCompare size={13} /> Binary Diff</button>
        <button type="button" className={tab === "blueprint" ? "active" : ""} onClick={() => setTab("blueprint")}><Network size={13} /> Blueprint</button>
      </div>

      {tab === "diff" ? (
        <div className="card card-pad col gap-12">
          <div className="card-title"><span className="head-ico"><GitCompare size={13} /></span><span className="glare-head">Binary &amp; Firmware Diff</span></div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">File A (baseline)</label>
              <div className="row gap-6">
                <input className="input mono grow" value={diffA} onChange={(e) => setDiffA(e.target.value)} placeholder="Pick baseline file…" />
                <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const p = await open({ multiple: false }); if (typeof p === "string") setDiffA(p); }}>Browse</button>
              </div>
            </div>
            <div className="field">
              <label className="field-label">File B (target)</label>
              <div className="row gap-6">
                <input className="input mono grow" value={diffB} onChange={(e) => setDiffB(e.target.value)} placeholder="Pick comparison file…" />
                <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const p = await open({ multiple: false }); if (typeof p === "string") setDiffB(p); }}>Browse</button>
              </div>
            </div>
          </div>
          <div className="row gap-8">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void runDiff()} disabled={diffBusy || !diffA || !diffB}>
              {diffBusy ? <span className="spinner" /> : <GitCompare size={14} />} Run diff
            </button>
          </div>
          {diffResult ? (
            <div className="col gap-12 mt-8">
              <div className="grid-4">
                <div className="card stat-card"><div className="stat-top"><span>Match</span></div><div className="stat-value">{diffResult.identical ? "Identical" : `${diffResult.changed_percent}%`}</div></div>
                <div className="card stat-card"><div className="stat-top"><span>Size delta</span></div><div className="stat-value">{diffResult.size_delta >= 0 ? `+${diffResult.size_delta}` : diffResult.size_delta} B</div></div>
                <div className="card stat-card"><div className="stat-top"><span>Entropy delta</span></div><div className="stat-value">{diffResult.entropy_delta >= 0 ? `+${diffResult.entropy_delta.toFixed(2)}` : diffResult.entropy_delta.toFixed(2)}</div></div>
                <div className="card stat-card"><div className="stat-top"><span>First diff offset</span></div><div className="stat-value">{diffResult.first_diff_offset !== null ? `0x${diffResult.first_diff_offset.toString(16)}` : "—"}</div></div>
              </div>
              <div className="grid-2">
                <div className="card card-pad">
                  <div className="card-title"><span className="badge badge-green">Added ({diffResult.added_iocs.length} IoCs · {diffResult.added_strings.length} strings)</span></div>
                  <pre className="preview-pre mt-8" style={{ maxHeight: 240 }}>{[...diffResult.added_iocs, ...diffResult.added_strings].slice(0, 80).join("\n") || "None"}</pre>
                </div>
                <div className="card card-pad">
                  <div className="card-title"><span className="badge badge-red">Removed ({diffResult.removed_iocs.length} IoCs · {diffResult.removed_strings.length} strings)</span></div>
                  <pre className="preview-pre mt-8" style={{ maxHeight: 240 }}>{[...diffResult.removed_iocs, ...diffResult.removed_strings].slice(0, 80).join("\n") || "None"}</pre>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : !analysis ? (
        <div className="card card-pad" style={{ padding: "42px 24px", textAlign: "center" }}>
          <div className="col" style={{ alignItems: "center", gap: 14, maxWidth: 480, margin: "0 auto" }}>
            <span className="head-ico" style={{ width: 42, height: 42, borderRadius: 12 }}><Crosshair size={20} /></span>
            <h2 className="glare-head" style={{ margin: 0, fontSize: 19 }}>Drop or select any artifact to inspect</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>PE / ELF headers, Shannon entropy, crypto constants, strings &amp; IoCs, Hex viewer, Binary diff and Blueprint export — 100% local on this PC.</p>
            <div className="row gap-8 mt-4">
              <button type="button" className="btn btn-primary" onClick={() => void pickFile()} disabled={busy}>
                <Upload size={15} /> Choose file to analyze
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setTab("diff")}>
                <GitCompare size={15} /> Compare two files
              </button>
            </div>
          </div>
        </div>
      ) : tab === "overview" ? (
        <div className="col gap-12">
          <div className="fusion-relations">
            <div className="card relation-node rn-blue" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><FileSearch size={13} /></span><span className="rn-label">Format</span></div>
              <div className="rn-value" style={{ fontSize: 15 }}>{analysis.format}</div>
              <div className="rn-meta">{analysis.arch || formatBytes(analysis.size)}</div>
            </div>
            <div className="card relation-node rn-violet" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><Activity size={13} /></span><span className="rn-label">Entropy</span></div>
              <div className="rn-value">{analysis.entropy.toFixed(2)} <span className="rn-unit">/ 8.0</span></div>
              <div className="rn-meta">{analysis.entropy >= 7.2 ? "Likely packed / encrypted" : analysis.entropy >= 6.5 ? "Compressed / dense" : "Normal structure"}</div>
            </div>
            <div className="card relation-node rn-cyan" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><ShieldAlert size={13} /></span><span className="rn-label">Risk Surface</span></div>
              <div className="rn-value">{analysis.risk_level} <span className="rn-unit">{analysis.risk_score}/100</span></div>
              <div className="rn-meta">{analysis.findings.length} finding{analysis.findings.length === 1 ? "" : "s"}</div>
            </div>
            <div className="card relation-node rn-emerald" style={{ cursor: "default" }}>
              <div className="rn-top"><span className="head-ico"><KeyRound size={13} /></span><span className="rn-label">Indicators &amp; Crypto</span></div>
              <div className="rn-value">{analysis.iocs.length} <span className="rn-unit">IoCs · {analysis.crypto_constants.length} crypto</span></div>
              <div className="rn-meta">{analysis.strings_total} strings extracted</div>
            </div>
          </div>

          <div className="split-main">
            <div className="card card-pad col gap-10">
              <div className="row-between">
                <div className="card-title"><span className="head-ico"><ShieldAlert size={13} /></span><span className="glare-head">Capability &amp; Risk Findings</span></div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(analysis.sha256, "SHA-256 copied")} title={analysis.sha256}>
                  <Copy size={12} /> SHA-256: <span className="mono">{analysis.sha256.slice(0, 12)}…</span>
                </button>
              </div>
              {analysis.findings.length === 0 ? (
                <div className="row gap-8 muted small"><ShieldCheck size={15} color="var(--green)" /> No suspicious capability markers flagged in this file.</div>
              ) : (
                <div className="col gap-8">
                  {analysis.findings.map((f, idx) => (
                    <div key={`${f.category}-${idx}`} className="card" style={{ padding: "9px 11px", background: "var(--surface-2)" }}>
                      <div className="row-between">
                        <b style={{ fontSize: 12.5 }}>{f.title}</b>
                        <span className={cls("badge", f.severity === "high" ? "badge-red" : f.severity === "medium" ? "badge-amber" : f.severity === "low" ? "badge-blue" : "")}>{f.severity} · {f.category}</span>
                      </div>
                      <div className="small muted mt-4">{f.detail}</div>
                      {f.matches.length ? (
                        <div className="tool-chips mt-4">
                          {f.matches.map((m) => <span key={m} className="tool-chip">{m}</span>)}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card card-pad col gap-10">
              <div className="card-title"><span className="head-ico"><Activity size={13} /></span><span className="glare-head">Entropy Profile &amp; Crypto</span></div>
              <div className="scope-spark" title="32-bucket Shannon entropy profile across the file (0–8)">
                {analysis.entropy_profile.map((val, i) => (
                  <span key={i} className={cls("scope-bar", val >= 7.2 && "hot")} style={{ height: `${Math.max(6, (val / 8) * 100)}%` }} title={`Chunk ${i + 1}: ${val.toFixed(2)} / 8.0`} />
                ))}
              </div>
              <div className="kv-grid">
                <div className="kv"><span className="k">File</span><span className="v mono">{analysis.name}</span></div>
                <div className="kv"><span className="k">Size</span><span className="v">{formatBytes(analysis.size)}</span></div>
                {analysis.arch ? <div className="kv"><span className="k">Architecture</span><span className="v">{analysis.arch}</span></div> : null}
                {analysis.subsystem ? <div className="kv"><span className="k">Subsystem</span><span className="v">{analysis.subsystem}</span></div> : null}
                <div className="kv"><span className="k">Crypto tables</span><span className="v">{analysis.crypto_constants.length ? analysis.crypto_constants.join(", ") : "None detected"}</span></div>
              </div>
            </div>
          </div>
        </div>
      ) : tab === "headers" ? (
        <div className="col gap-12">
          {analysis.mitigations.length ? (
            <div className="card card-pad">
              <div className="card-title mb-12"><span className="head-ico"><ShieldCheck size={13} /></span><span className="glare-head">Exploit Mitigations</span></div>
              <div className="grid-4">
                {analysis.mitigations.map((m) => (
                  <div key={m.name} className="card" style={{ padding: "9px 11px" }} title={m.detail}>
                    <div className="row-between">
                      <b style={{ fontSize: 12 }}>{m.name}</b>
                      <span className={cls("badge", m.enabled ? "badge-green" : "badge-amber")}>{m.enabled ? <Check size={10} /> : null} {m.enabled ? "On" : "Off"}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="card card-pad">
            <div className="card-title mb-12"><span className="head-ico"><Layers size={13} /></span><span className="glare-head">Sections ({analysis.sections.length})</span></div>
            {analysis.sections.length === 0 ? (
              <div className="muted small">No PE section table found for {analysis.format}.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="scope-table">
                  <thead><tr><th>Section</th><th>VA</th><th>VSize</th><th>Raw</th><th>RawSize</th><th>Entropy</th><th>Flags</th></tr></thead>
                  <tbody>
                    {analysis.sections.map((s) => (
                      <tr key={`${s.name}-${s.virtual_address}`}>
                        <td className="mono">{s.name}</td>
                        <td className="mono">{s.virtual_address}</td>
                        <td>{formatBytes(s.virtual_size)}</td>
                        <td className="mono">{s.raw_offset}</td>
                        <td>{formatBytes(s.raw_size)}</td>
                        <td><span className={cls("badge", s.entropy >= 7.2 && "badge-red")}>{s.entropy.toFixed(2)}</span></td>
                        <td><span className={cls("badge", s.rwx ? "badge-red" : "badge-blue")}>{s.flags || "—"}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {analysis.imports.length ? (
            <div className="card card-pad">
              <div className="card-title mb-12"><span className="head-ico"><Sparkles size={13} /></span><span className="glare-head">Referenced Libraries ({analysis.imports.length})</span></div>
              <div className="tool-chips">
                {analysis.imports.map((imp) => <span key={imp} className="tool-chip" onClick={() => copyText(imp, `Copied ${imp}`)} style={{ cursor: "pointer" }}>{imp}</span>)}
              </div>
            </div>
          ) : null}
        </div>
      ) : tab === "strings" ? (
        <div className="col gap-12">
          <div className="row wrap gap-8">
            <div className="input-wrap grow" style={{ maxWidth: 360 }}>
              <Search size={14} />
              <input className="input" style={{ paddingLeft: 32 }} placeholder="Filter strings and IoCs…" value={strFilter} onChange={(e) => setStrFilter(e.target.value)} />
            </div>
            <div className="hub-tabs">
              {["all", "url", "ip", "email", "registry", "secret"].map((k) => (
                <button key={k} type="button" className={iocFilter === k ? "active" : ""} onClick={() => setIocFilter(k)}>{k}</button>
              ))}
            </div>
          </div>
          <div className="split-main">
            <div className="card card-pad">
              <div className="card-title mb-12"><span className="head-ico"><ShieldAlert size={13} /></span><span className="glare-head">Indicators ({filteredIocs.length})</span></div>
              <div className="col gap-6" style={{ maxHeight: 420, overflowY: "auto" }}>
                {filteredIocs.length === 0 ? <div className="muted small">No indicators matched.</div> : filteredIocs.map((ioc, idx) => (
                  <div key={`${ioc.kind}-${idx}`} className="row-between" style={{ padding: "5px 8px", borderRadius: 8, background: "var(--surface-2)" }}>
                    <span className="row gap-6" style={{ minWidth: 0 }}>
                      <span className={cls("badge", ioc.kind === "secret" ? "badge-red" : "badge-blue")}>{ioc.kind}</span>
                      <span className="mono small ellipsis">{ioc.value}</span>
                    </span>
                    <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} title="Copy indicator" onClick={() => copyText(ioc.value, "Copied indicator")}><Copy size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
            <div className="card card-pad">
              <div className="card-title mb-12"><span className="head-ico"><FileCode2 size={13} /></span><span className="glare-head">Strings ({filteredStrings.length} / {analysis.strings_total})</span></div>
              <pre className="preview-pre" style={{ maxHeight: 420 }}>{filteredStrings.join("\n") || "No strings matched."}</pre>
            </div>
          </div>
        </div>
      ) : tab === "hex" ? (
        <div className="card card-pad col gap-10">
          <div className="row-between">
            <div className="card-title"><span className="head-ico"><Binary size={13} /></span><span className="glare-head">Hex &amp; ASCII Inspector</span></div>
            <div className="row gap-6" style={{ alignItems: "center" }}>
              <span className="badge mono">0x{hexOffset.toString(16).padStart(8, "0")} / {formatBytes(analysis.size)}</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={hexBusy || hexOffset === 0} onClick={() => void loadHex(hexOffset - 2048)}><ChevronLeft size={13} /> Prev</button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={hexBusy || hexOffset + 2048 >= analysis.size} onClick={() => void loadHex(hexOffset + 2048)}>Next <ChevronRight size={13} /></button>
            </div>
          </div>
          {hexBusy ? <div className="row muted"><Spinner /> Reading slice…</div> : (
            <div className="scope-hex">
              {hexLines.map((l) => (
                <div key={l.offset} className="scope-hex-row">
                  <span className="sh-off">{l.offset}</span>
                  <span className="sh-bytes">{l.hex}</span>
                  <span className="sh-asc">{l.ascii}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="card card-pad col gap-10">
          <div className="row-between">
            <div className="card-title"><span className="head-ico"><Network size={13} /></span><span className="glare-head">Capability Blueprint</span></div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={downloadBlueprintSvg}><Download size={13} /> Download SVG</button>
          </div>
          <div style={{ overflowX: "auto", borderRadius: 12, border: "1px solid var(--line)", background: "#071127", padding: 12 }}>
            <svg ref={svgRef} viewBox={`0 0 880 ${Math.max(260, 90 + Math.ceil((blueprintNodes.length - 1) / 3) * 110)}`} width="100%" style={{ display: "block" }}>
              {blueprintNodes.slice(1).map((n, i) => {
                const col = i % 3;
                const row = Math.floor(i / 3);
                const x = 60 + col * 270;
                const y = 130 + row * 105;
                return (
                  <g key={n.id}>
                    <path d={`M440 76 C440 105, ${x + 110} 95, ${x + 110} ${y}`} stroke={n.color} strokeOpacity="0.65" strokeWidth="1.8" fill="none" />
                    <rect x={x} y={y} width="220" height="74" rx="12" fill="#0f1d3d" stroke={n.color} strokeWidth="1.4" />
                    <text x={x + 14} y={y + 22} fill={n.color} fontSize="9.5" fontWeight="700" fontFamily="Inter, sans-serif">{n.kind}</text>
                    <text x={x + 14} y={y + 42} fill="#f8fafc" fontSize="13" fontWeight="700" fontFamily="Inter, sans-serif">{n.title.slice(0, 26)}</text>
                    <text x={x + 14} y={y + 60} fill="#94a3b8" fontSize="10.5" fontFamily="Inter, sans-serif">{n.sub.slice(0, 32)}</text>
                  </g>
                );
              })}
              {blueprintNodes[0] ? (
                <g>
                  <rect x="310" y="12" width="260" height="64" rx="14" fill="#172b5e" stroke="#38bdf8" strokeWidth="1.8" />
                  <text x="440" y="31" textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="700" fontFamily="Inter, sans-serif">{blueprintNodes[0].kind}</text>
                  <text x="440" y="50" textAnchor="middle" fill="#ffffff" fontSize="14" fontWeight="750" fontFamily="Inter, sans-serif">{blueprintNodes[0].title.slice(0, 28)}</text>
                  <text x="440" y="66" textAnchor="middle" fill="#cbd5e1" fontSize="10.5" fontFamily="Inter, sans-serif">{blueprintNodes[0].sub.slice(0, 38)}</text>
                </g>
              ) : null}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
}
