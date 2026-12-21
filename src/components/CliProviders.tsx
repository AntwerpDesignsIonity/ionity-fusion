// SPDX-License-Identifier: LicenseRef-CP-ionity
import { useCallback, useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Unplug,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { CliLoginView, CliProviderStatusView } from "../lib/types";
import { cls } from "../lib/format";
import { Modal, Spinner, useToast } from "./ui";

const CATEGORY_ORDER = ["Cloud & hosting", "Code & DevOps", "DNS & domains", "Data & BaaS", "Containers", "Package registries"];

function initials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return "CL";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          toast("success", `${label} copied.`);
        } catch {
          toast("error", "Could not copy to the clipboard.");
        }
      }}
    >
      <Copy size={13} /> Copy
    </button>
  );
}

export function CliProvidersPanel() {
  const toast = useToast();
  const [providers, setProviders] = useState<CliProviderStatusView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<CliProviderStatusView | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [login, setLogin] = useState<CliLoginView | null>(null);
  const [token, setToken] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      setProviders(await api.cliProvidersList());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Keep the selected card in sync with refreshed list data.
  useEffect(() => {
    if (!active) return;
    const fresh = providers.find((p) => p.id === active.id);
    if (fresh && (fresh.state !== active.state || fresh.status_label !== active.status_label || fresh.last_checked !== active.last_checked)) {
      setActive(fresh);
    }
  }, [providers, active]);

  // Poll a running CLI-managed login while the modal is open.
  useEffect(() => {
    if (!active || !login?.running) return;
    const providerId = active.id;
    const timer = window.setInterval(async () => {
      try {
        const view = await api.cliProviderLoginPoll(providerId);
        setLogin(view);
        if (!view.running) {
          await load(true);
        }
      } catch {
        /* best effort */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active, login?.running, load]);

  const refresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  };

  const openConnect = (provider: CliProviderStatusView) => {
    setActive(provider);
    setLogin(null);
    setToken("");
  };

  const closeModal = async () => {
    if (active && login?.running) {
      try { await api.cliProviderLoginCancel(active.id); } catch { /* ignore */ }
    }
    setActive(null);
    setLogin(null);
    setToken("");
  };

  const startLogin = async () => {
    if (!active) return;
    setBusyId(active.id);
    try {
      const view = await api.cliProviderLoginStart(active.id);
      setLogin(view);
      setProviders((prev) => prev.map((p) => p.id === active.id ? { ...p, login_running: true } : p));
      if (view.url) {
        openUrl(view.url).catch(() => {});
      }
      toast("info", `${active.name} login started — complete the HTTPS sign-in in your browser.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const checkLoginStatus = async () => {
    if (!active) return;
    try {
      const view = await api.cliProviderLoginPoll(active.id);
      setLogin(view);
      if (!view.running) {
        await load(true);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const cancelLogin = async () => {
    if (!active) return;
    try {
      const view = await api.cliProviderLoginCancel(active.id);
      setLogin(view);
      await load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const saveToken = async () => {
    if (!active || !token.trim() || tokenBusy) return;
    setTokenBusy(true);
    try {
      const updated = await api.cliProviderSaveToken(active.id, token.trim());
      setToken("");
      await load(true);
      setActive(updated);
      toast("success", `${active.name} connected over HTTPS. Credentials are encrypted in your vault and injected only into Agent runs as environment variables.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setTokenBusy(false);
    }
  };

  const disconnect = async (provider: CliProviderStatusView) => {
    if (!window.confirm(`Disconnect ${provider.name} from Ionity Fusion? Saved token credentials are removed from the vault. Vendor CLI sessions stay managed by the CLI itself.`)) return;
    setBusyId(provider.id);
    try {
      const next = await api.cliProviderDisconnect(provider.id);
      setProviders(next);
      await load(true);
      toast("success", `${provider.name} disconnected.`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers.filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.id.includes(q));
  }, [providers, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, CliProviderStatusView[]>();
    for (const p of visible) {
      const cat = p.category || "Other";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(p);
    }
    return [...map.entries()].sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a[0]);
      const ib = CATEGORY_ORDER.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [visible]);

  const counts = useMemo(() => ({
    green: providers.filter((p) => p.state === "green").length,
    orange: providers.filter((p) => p.state === "orange").length,
    red: providers.filter((p) => p.state === "red").length,
  }), [providers]);

  return (
    <div className="page fade-in cli-providers-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Terminal size={13} /> Connections · CLI Providers <span className="cp-pill">CP-ionity</span></div>
          <h1 className="page-title" style={{ marginTop: 6 }}>CLI Providers</h1>
          <p className="page-sub">Connect major CLIs over HTTPS only — Google Cloud, Azure, Cloudflare, GoDaddy, GitHub and more. Vendor sign-in happens in your browser or via device code; tokens are validated against an allowlisted HTTPS endpoint, stored encrypted in your vault and injected into Agent runs only as environment variables.</p>
        </div>
        <div className="row wrap gap-8" style={{ flex: "none", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={() => void refresh()} disabled={loading || refreshing}>
            {refreshing ? <span className="spinner" /> : <RefreshCw size={15} />} Refresh status
          </button>
        </div>
      </div>

      <div className="cp-legend card card-pad mb-14">
        <div className="row wrap gap-14" style={{ alignItems: "center" }}>
          <span className="row gap-6 small"><i className="sd-dot green" /> <b>Green</b> connected &amp; verified</span>
          <span className="row gap-6 small"><i className="sd-dot orange" /> <b>Orange</b> sign-in needed / in progress</span>
          <span className="row gap-6 small"><i className="sd-dot red" /> <b>Red</b> CLI missing / not connected</span>
          <span className="grow" />
          <span className="badge badge-green">{counts.green} connected</span>
          <span className="badge badge-amber">{counts.orange} need sign-in</span>
          <span className="badge badge-red">{counts.red} not ready</span>
          <span className="badge"><Lock size={11} /> HTTPS only</span>
        </div>
      </div>

      <div className="cp-toolbar mb-14">
        <div className="canvas-search" style={{ margin: 0, maxWidth: 420 }}>
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search CLI providers…" aria-label="Search CLI providers" />
          {query ? <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setQuery("")} aria-label="Clear search"><X size={12} /></button> : null}
        </div>
        <div className="small muted">Credentials never appear in prompts, logs or activity — only environment variable names are shown.</div>
      </div>

      {error ? <div className="banner error mb-14"><CircleAlert size={15} /> {error}</div> : null}
      {loading && providers.length === 0 ? (
        <div className="card card-pad row muted" style={{ gap: 8 }}><Spinner /> Checking installed CLIs and saved HTTPS credentials…</div>
      ) : (
        grouped.map(([category, list]) => (
          <section key={category} className="mb-18">
            <div className="cp-cat-label">{category}</div>
            <div className="cp-grid">
              {list.map((p) => (
                <article key={p.id} className={cls("cp-card", `state-${p.state}`)} data-provider={p.id}>
                  <div className="cp-card-head">
                    <div className={cls("cp-logo", `tone-${p.state}`)}>{initials(p.name)}</div>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="cp-name">{p.name}</div>
                      <div className="cp-status-line"><i className={`sd-dot ${p.state}`} /> <span>{p.status_label}</span></div>
                    </div>
                    <span className={cls("badge", p.state === "green" ? "badge-green" : p.state === "orange" ? "badge-amber" : "badge-red")}>
                      <i className={`sd-dot ${p.state}`} /> {p.state === "green" ? "Connected" : p.state === "orange" ? "Action needed" : "Not ready"}
                    </span>
                  </div>
                  <p className="cp-message">{p.message}</p>
                  <div className="cp-lines">
                    <div className="cp-line">
                      <i className={cls("sd-dot", p.cli_installed ? (p.cli_authenticated ? "green" : "orange") : "red")} />
                      <span className="cp-line-k">CLI</span>
                      <span className="cp-line-v">{p.cli_installed ? (p.cli_authenticated ? `Signed in${p.account ? ` · ${p.account}` : ""}` : "Installed — not signed in") : "Not installed on PATH"}</span>
                    </div>
                    <div className="cp-line">
                      <i className={cls("sd-dot", p.state === "green" ? "green" : p.state === "orange" ? "orange" : "red")} />
                      <span className="cp-line-k">Auth</span>
                      <span className="cp-line-v">{p.state === "green" ? (p.token_configured ? `HTTPS token saved · ${p.token_hint}` : "Vendor CLI session active") : p.can_token ? "Browser login or HTTPS token available" : "Run the vendor CLI login over HTTPS"}</span>
                    </div>
                    <div className="cp-line">
                      <i className={cls("sd-dot", "green")} />
                      <span className="cp-line-k">HTTPS</span>
                      <span className="cp-line-v">Encrypted vault storage · env-only injection</span>
                    </div>
                    {p.env_names.length ? (
                      <div className="cp-line">
                        <i className="sd-dot green" />
                        <span className="cp-line-k">Env</span>
                        <span className="cp-line-v mono">{p.env_names.join(", ")}</span>
                      </div>
                    ) : null}
                  </div>
                  <div className="cp-actions">
                    <button type="button" className={cls("btn btn-sm", p.state === "green" ? "btn-secondary" : "btn-primary")} onClick={() => openConnect(p)}>
                      {p.state === "green" ? <RefreshCw size={13} /> : <Lock size={13} />} {p.state === "green" ? "Manage" : "Connect over HTTPS"}
                    </button>
                    {p.token_configured ? (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busyId === p.id} onClick={() => void disconnect(p)}>
                        <Unplug size={13} /> Disconnect
                      </button>
                    ) : null}
                    <span className="grow" />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => openUrl(p.docs_url).catch(() => toast("error", "Could not open the documentation page."))} title="Open provider CLI documentation">
                      <ExternalLink size={13} /> Docs
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))
      )}

      <div className="banner info">
        <ShieldCheck size={16} />
        <span><b>How CLI Providers stay safe.</b> HTTPS is enforced for every validation URL (allowlisted provider hosts only). Vendor CLIs handle their own OAuth/device login in the browser; for providers without a CLI login (for example GoDaddy) the token is checked over HTTPS before it is stored in your AES-256-GCM vault. Credentials reach Agent runs only as environment variables — never in prompts, logs or activity. <span className="mono">LicenseRef-CP-ionity</span>.</span>
      </div>

      {active ? (
        <Modal
          title={`${active.name} — connect over HTTPS`}
          subtitle={active.notes}
          icon={<Lock size={18} />}
          size="md"
          onClose={() => void closeModal()}
          footer={<button type="button" className="btn btn-secondary" onClick={() => void closeModal()}>Close</button>}
        >
          <div className="cp-modal-status">
            <i className={`sd-dot ${active.state}`} />
            <b>{active.status_label}</b>
            <span className="muted small">{active.message}</span>
          </div>

          {active.can_login ? (
            <div className="cp-auth-block">
              <div className="cp-auth-title"><Terminal size={14} /> Option 1 · Browser / device sign-in (HTTPS)</div>
              <p className="small muted">Starts the official <span className="mono">{active.cli_names[0]}</span> login. A browser tab opens automatically over HTTPS; for Azure a device code is shown below to enter on Microsoft’s page. Your vendor session stays in the CLI’s own credential store.</p>
              {login?.running ? (
                <div className="cp-login-live">
                  <div className="row wrap gap-8" style={{ alignItems: "center" }}>
                    <span className="row gap-6 small"><span className="spinner" style={{ width: 12, height: 12, borderWidth: 1.5 }} /> {login.message}</span>
                    <span className="grow" />
                    {login.url ? <button type="button" className="btn btn-primary btn-sm" onClick={() => openUrl(login.url!).catch(() => {})}><ExternalLink size={13} /> Open sign-in page</button> : null}
                  </div>
                  {login.code ? (
                    <div className="cp-code-box"><span className="small muted">Device code</span><b className="mono">{login.code}</b><CopyValue value={login.code} label="Device code" /></div>
                  ) : null}
                  {login.output_tail ? <pre className="cp-login-output">{login.output_tail}</pre> : null}
                  <div className="row wrap gap-8 mt-8">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void checkLoginStatus()}>I&apos;ve finished — check status</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void cancelLogin()}>Cancel login</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void startLogin()} disabled={busyId === active.id}>
                  {busyId === active.id ? <span className="spinner" /> : <Lock size={13} />} Start CLI login over HTTPS
                </button>
              )}
              {login && !login.running && login.message ? <div className="small muted mt-8">{login.message}</div> : null}
            </div>
          ) : null}

          {active.can_token ? (
            <div className="cp-auth-block">
              <div className="cp-auth-title"><KeyRound size={14} /> {active.can_login ? "Option 2 · " : "Option 1 · "}HTTPS token / key</div>
              <p className="small muted">{active.token_help || "Validated over HTTPS, stored encrypted, injected only as environment variables."}</p>
              <div className="field">
                <label className="field-label" htmlFor="cp-token">{active.token_label || "Token"}</label>
                <input
                  id="cp-token"
                  className="input mono"
                  style={{ fontSize: 12.5 }}
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={active.token_placeholder || "Paste token"}
                  autoComplete="off"
                  disabled={tokenBusy}
                />
                <div className="field-hint">Required env: <span className="mono">{active.token_env_names.join(", ")}</span>. Values are encrypted in your vault and never shown again.</div>
              </div>
              <button type="button" className="btn btn-primary btn-sm mt-8" onClick={() => void saveToken()} disabled={tokenBusy || !token.trim()}>
                {tokenBusy ? <span className="spinner" /> : <Check size={13} />} {tokenBusy ? "Validating over HTTPS…" : "Validate over HTTPS & save"}
              </button>
            </div>
          ) : null}

          {active.can_token && !active.can_login && active.can_cli && active.cli_installed ? (
            <div className="small muted mt-8">This provider uses token authentication on this PC. Sign in with <span className="mono">{active.cli_names[0]}</span> in a terminal if you also want the CLI itself signed in; Fusion detects it automatically on Refresh.</div>
          ) : null}

          {!active.can_login && !active.can_token ? (
            <div className="cp-auth-block">
              <div className="cp-auth-title"><Terminal size={14} /> Vendor CLI sign-in</div>
              <p className="small muted">{active.cli_installed ? `Sign in with ${active.cli_names[0]} in a terminal (for example "docker login" or "aws configure sso"), then press Refresh status. Fusion detects the active session automatically.` : `${active.name} CLI was not found on PATH. Install it from the documentation, sign in, then press Refresh status.`}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openUrl(active.docs_url).catch(() => {})}><ExternalLink size={13} /> Open CLI documentation</button>
            </div>
          ) : null}

          {active.token_configured ? (
            <div className="cp-connected-box">
              <ShieldCheck size={15} />
              <div>
                <b>Encrypted credential active</b>
                <div className="small muted">Token hint <span className="mono">{active.token_hint}</span> · injected as <span className="mono">{active.env_names.join(", ")}</span> for Agent runs only.</div>
              </div>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
