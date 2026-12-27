import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Check, ChevronDown, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import type { CloudStatus } from "../lib/types";
import { cls } from "../lib/format";

function GoogleMark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.15-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.85 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.67-2.84z" />
      <path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.67 2.84C6.71 7.29 9.14 5.36 12 5.36z" />
    </svg>
  );
}

function playUnlockChime(audio: AudioContext | null) {
  try {
    const ctx = audio ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = now + idx * 0.09;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.17, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
    window.setTimeout(() => { if (!audio) void ctx.close().catch(() => {}); }, 1800);
  } catch {
    /* sound is a nice-to-have; never block entry */
  }
}

const CONFETTI = [
  { left: "6%", top: "18%", rotate: 28, delay: 0, color: "#5746e3" },
  { left: "14%", top: "64%", rotate: -32, delay: 1.6, color: "#00b39c" },
  { left: "22%", top: "34%", rotate: 18, delay: 0.8, color: "#4285f4" },
  { left: "11%", top: "84%", rotate: 55, delay: 2.3, color: "#8b7cf6" },
  { left: "29%", top: "12%", rotate: -14, delay: 1.2, color: "#21b8a6" },
  { left: "36%", top: "76%", rotate: 36, delay: 0.4, color: "#6d5ce8" },
  { left: "64%", top: "16%", rotate: -40, delay: 1.9, color: "#27a7e7" },
  { left: "71%", top: "62%", rotate: 22, delay: 0.6, color: "#5746e3" },
  { left: "78%", top: "30%", rotate: 60, delay: 2.6, color: "#00b39c" },
  { left: "86%", top: "72%", rotate: -20, delay: 1.1, color: "#4285f4" },
  { left: "92%", top: "22%", rotate: 42, delay: 0.2, color: "#8b7cf6" },
  { left: "83%", top: "88%", rotate: 12, delay: 1.7, color: "#21b8a6" },
  { left: "44%", top: "90%", rotate: -55, delay: 2.0, color: "#a78bfa" },
  { left: "57%", top: "8%", rotate: 32, delay: 0.9, color: "#7dd3fc" },
];

type LocalProfile = { name: string; createdAt: string; lastUsedAt: string };
const PROFILES_KEY = "fusion.profiles";
const CURRENT_PROFILE_KEY = "fusion.profile";

function loadProfiles(): LocalProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => p && typeof p.name === "string" && p.name.trim()).map((p) => ({
      name: String(p.name).trim(),
      createdAt: typeof p.createdAt === "string" ? p.createdAt : new Date().toISOString(),
      lastUsedAt: typeof p.lastUsedAt === "string" ? p.lastUsedAt : new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

function saveLocalProfile(name: string): LocalProfile[] {
  const clean = name.trim().slice(0, 60);
  if (!clean) return loadProfiles();
  const now = new Date().toISOString();
  const list = loadProfiles();
  const existing = list.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (existing) {
    existing.lastUsedAt = now;
  } else {
    list.push({ name: clean, createdAt: now, lastUsedAt: now });
  }
  list.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(list.slice(0, 12)));
    localStorage.setItem(CURRENT_PROFILE_KEY, existing ? existing.name : clean);
  } catch { /* storage unavailable */ }
  return list.slice(0, 12);
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

/** First landing screen: asks for a name (local profiles are remembered), then a small setup step
 *  ("help me set up everything" or "skip"). Google sign-in remains available as a secondary option
 *  and remembers the profile via the signed-in Google/Firebase account. */
export function StartGate({
  onDone,
  onSkip,
  onConfigure,
  onSetup,
}: {
  onDone: (profileName?: string) => void;
  onSkip: () => void;
  onConfigure: () => void;
  onSetup: (profileName: string) => void;
}) {
  const saved = loadProfiles();
  const lastProfile = (() => { try { return localStorage.getItem(CURRENT_PROFILE_KEY) || ""; } catch { return ""; } })();
  const [step, setStep] = useState<"name" | "setup">("name");
  const [profiles, setProfiles] = useState<LocalProfile[]>(saved);
  const [name, setName] = useState(lastProfile || saved[0]?.name || "");
  const [profileName, setProfileName] = useState("");
  const [nameError, setNameError] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [googleOpen, setGoogleOpen] = useState(false);
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [projectId, setProjectId] = useState("");
  const [firebaseKey, setFirebaseKey] = useState("");
  const audioRef = useRef<AudioContext | null>(null);
  const openTimer = useRef<number | null>(null);
  const gateRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);

  // Mouse-follow 3D: the lock and the "Help me set up everything" card tilt with the pointer.
  useEffect(() => {
    const el = gateRef.current;
    if (!el) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
    if (reduce || !fine) return;
    let raf = 0;
    let tx = 0, ty = 0, cx = 0, cy = 0;
    const tick = () => {
      raf = 0;
      cx += (tx - cx) * 0.12;
      cy += (ty - cy) * 0.12;
      el.style.setProperty("--sg-mx", cx.toFixed(3));
      el.style.setProperty("--sg-my", cy.toFixed(3));
      if (Math.abs(tx - cx) > 0.002 || Math.abs(ty - cy) > 0.002) raf = requestAnimationFrame(tick);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const onMove = (event: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      tx = Math.max(-1, Math.min(1, (event.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      ty = Math.max(-1, Math.min(1, (event.clientY - (r.top + r.height / 2)) / (r.height / 2)));
      queue();
    };
    const onLeave = () => { tx = 0; ty = 0; queue(); };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (event: PointerEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) setProfileOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setProfileOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [profileOpen]);

  useEffect(() => {
    let cancelled = false;
    api.getCloudStatus().then((s) => {
      if (cancelled) return;
      setStatus(s);
      setClientId(s.client_id || "");
      setProjectId(s.project_id || "");
      // If Google already remembers a signed-in profile, offer it quietly as a saved profile.
      if (s.signed_in) {
        const label = (s.name || (s.email ? s.email.split("@")[0] : "") || "").trim();
        if (label) {
          setProfiles((prev) => {
            if (prev.some((p) => p.name.toLowerCase() === label.toLowerCase())) return prev;
            return [{ name: label, createdAt: s.uid || new Date().toISOString(), lastUsedAt: new Date().toISOString() }, ...prev].slice(0, 12);
          });
        }
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (openTimer.current) window.clearTimeout(openTimer.current);
    };
  }, []);

  const primeAudio = () => {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioRef.current) audioRef.current = new Ctx();
      if (audioRef.current.state === "suspended") void audioRef.current.resume();
    } catch { /* ignore */ }
  };

  const chooseName = (raw: string) => {
    const clean = raw.trim().slice(0, 60);
    if (!clean) {
      setNameError("Please enter your name first.");
      return;
    }
    const list = saveLocalProfile(clean);
    setProfiles(list);
    setName(clean);
    setProfileName(clean);
    setNameError("");
    setError("");
    setGoogleOpen(false);
    setConfigOpen(false);
    primeAudio();
    setStep("setup");
  };

  const finishWithProfile = (mode: "setup" | "skip") => {
    if (opening) return;
    setOpening(true);
    primeAudio();
    playUnlockChime(audioRef.current);
    openTimer.current = window.setTimeout(() => {
      if (mode === "setup") onSetup(profileName);
      else onDone(profileName);
    }, 950);
  };

  const runGoogleSignIn = async () => {
    setBusy(true);
    setError("");
    try {
      const s = await api.googleSignIn();
      const label = (s.name || (s.email ? s.email.split("@")[0] : "") || "there").trim();
      const list = saveLocalProfile(label);
      setProfiles(list);
      setProfileName(label);
      setStatus(s);
      setGoogleOpen(false);
      setConfigOpen(false);
      setOpening(true);
      playUnlockChime(audioRef.current);
      openTimer.current = window.setTimeout(() => onDone(label), 1650);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message.toLowerCase().includes("configure") ? "Google sign-in is not configured yet." : message);
      setConfigOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const beginGoogle = async () => {
    if (busy || opening) return;
    primeAudio();
    setError("");
    setGoogleOpen(true);
    if (status && !status.configured) {
      setError("Google sign-in is not configured yet.");
      setConfigOpen(true);
      return;
    }
    await runGoogleSignIn();
  };

  const saveConfigAndSignIn = async (event: FormEvent) => {
    event.preventDefault();
    if (savingConfig || busy) return;
    setError("");
    if (!clientId.trim() || !projectId.trim()) {
      setError("OAuth Client ID and Firebase Project ID are required.");
      return;
    }
    if ((!status?.has_client_secret && !clientSecret.trim()) || (!status?.has_firebase_api_key && !firebaseKey.trim())) {
      setError("Client secret and Firebase Web API key are required the first time.");
      return;
    }
    setSavingConfig(true);
    try {
      const savedStatus = await api.saveCloudConfig({
        client_id: clientId.trim(),
        client_secret: clientSecret.trim() || null,
        firebase_api_key: firebaseKey.trim() || null,
        project_id: projectId.trim(),
      });
      setStatus(savedStatus);
      setClientSecret("");
      setFirebaseKey("");
      setConfigOpen(false);
      primeAudio();
      await runGoogleSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div ref={gateRef} className={cls("start-gate", opening && "open", (error || configOpen || googleOpen) && "has-panel")}>
      <div className="start-gate-confetti" aria-hidden="true">
        {CONFETTI.map((c, i) => (
          <i
            key={i}
            style={{
              left: c.left,
              top: c.top,
              backgroundColor: c.color,
              animationDelay: `${c.delay}s`,
              ["--r" as string]: `${c.rotate}deg`,
            } as CSSProperties}
          />
        ))}
      </div>
      <div className="start-gate-bg" aria-hidden="true" />

      <header className="start-gate-top">
        <div className="start-gate-lockup">
          <div className="start-gate-lockup-row">
            <img className="start-gate-wordmark" src="/brand/ionity-wordmark.png" alt="Ionity" />
            <img className="start-gate-fusion-word" src="/brand/ionity-fusion-word.png" alt="Fusion" />
          </div>
          <span className="start-gate-lockup-sub">WITH AEDi</span>
        </div>
      </header>

      <main className="start-gate-main">
        <div className="start-gate-lock" aria-hidden="true">
          <span className="start-gate-halo" />
          <span className="start-gate-ring" />
          <svg viewBox="0 0 120 136" width="92" height="104">
            <path className="gate-shackle" d="M34 58V42a26 26 0 0 1 52 0v16" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" />
            <rect className="gate-body" x="20" y="56" width="80" height="66" rx="16" fill="currentColor" />
            <circle cx="60" cy="84" r="7" className="gate-keyhole" />
            <rect x="57" y="88" width="6" height="17" rx="3" className="gate-keyhole" />
          </svg>
        </div>

        {opening ? (
          <div className="start-gate-welcome">
            <h1>Welcome{profileName ? `, ${profileName}` : ""}.</h1>
            <p>Opening Ionity Fusion…</p>
          </div>
        ) : step === "name" ? (
          <>
            <h1 className="start-gate-headline">What&apos;s your <span>name?</span></h1>
            <p className="start-gate-subline">We&apos;ll keep a local profile on this PC so your workspace remembers you.</p>

            <form className="start-gate-nameform" onSubmit={(e) => { e.preventDefault(); chooseName(name); }}>
              <input
                className="start-gate-nameinput"
                value={name}
                onChange={(e) => { setName(e.target.value); setNameError(""); }}
                placeholder="Your name"
                aria-label="Your name"
                autoFocus
                maxLength={60}
                disabled={busy || opening}
              />
              <button type="submit" className="start-gate-save start-gate-namego" disabled={busy || opening || !name.trim()}>
                <span>Continue</span>
                <span className="sg-arrow" aria-hidden="true">→</span>
              </button>
            </form>
            {nameError ? <div className="start-gate-error" role="alert"><span>{nameError}</span></div> : null}

            {profiles.length > 0 ? (
              <div className="start-gate-profiles" ref={profileMenuRef}>
                <span className="start-gate-profiles-label">Saved profiles</span>
                <div className={cls("sg-profile-dropdown", profileOpen && "open")}>
                  <button
                    type="button"
                    className="sg-profile-trigger"
                    onClick={() => setProfileOpen((open) => !open)}
                    aria-haspopup="listbox"
                    aria-expanded={profileOpen}
                    title="Choose a saved local profile"
                  >
                    <span className="start-gate-avatar">{initials(name || profiles[0].name)}</span>
                    <span className="sg-profile-copy">
                      <b>{name || profiles[0].name}</b>
                      <small>{profiles.length} saved on this PC &middot; switch profile</small>
                    </span>
                    <ChevronDown size={15} className="sg-profile-chev" />
                  </button>
                  {profileOpen ? (
                    <div className="sg-profile-menu" role="listbox" aria-label="Saved profiles">
                      {profiles.map((p) => {
                        const active = p.name.toLowerCase() === (name || "").trim().toLowerCase();
                        return (
                          <button
                            key={p.name}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={cls("sg-profile-option", active && "active")}
                            onClick={() => { setProfileOpen(false); chooseName(p.name); }}
                          >
                            <span className="start-gate-avatar">{initials(p.name)}</span>
                            <span className="grow">
                              <b>{p.name}</b>
                              <small>Local profile &middot; opens workspace setup</small>
                            </span>
                            {active ? <Check size={14} /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="start-gate-or"><span>or</span></div>

            <button type="button" className="start-gate-google start-gate-google-secondary" onClick={() => void beginGoogle()} disabled={busy || opening}>
              {busy ? <span className="spinner dark" /> : <GoogleMark size={16} />}
              <span>{busy ? "Waiting for Google sign-in…" : "Continue with Google"}</span>
            </button>
            <div className="start-gate-google-note">Uses your Google account and remembers your profile across devices.</div>

            {error ? (
              <div className="start-gate-error" role="alert">
                <span>{error}</span>
                <button type="button" className="start-gate-linkbtn" onClick={() => setConfigOpen((v) => !v)}>{configOpen ? "Hide setup" : "Configure here"}</button>
                <button type="button" className="start-gate-linkbtn muted" onClick={onSkip}>Skip</button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="start-gate-step2">
              <span className="badge badge-green">Local profile saved</span>
              <h1 className="start-gate-headline" style={{ marginTop: 14 }}>Hi {profileName}.</h1>
              <p className="start-gate-subline">Let AEDi help you set up your workspace, folder, AI connection and preferences — or skip straight in.</p>
              <div className="start-gate-actions">
                <button type="button" className="start-gate-setup-btn" onClick={() => finishWithProfile("setup")} disabled={opening}>
                  <span className="start-gate-setup-icon" aria-hidden="true">✦</span>
                  <span>
                    <b>Help me set up everything</b>
                    <small>Folder, AI provider, local OCR, backup &amp; guardrails</small>
                  </span>
                </button>
                <button type="button" className="start-gate-skip-btn" onClick={() => finishWithProfile("skip")} disabled={opening}>
                  Skip for now
                </button>
              </div>
              <div className="start-gate-step2-foot">
                <button type="button" className="start-gate-linkbtn start-gate-secondary-link" onClick={() => { setStep("name"); setError(""); setProfileOpen(true); }}><ShieldCheck size={13} /> Use another profile</button>
                <button type="button" className="start-gate-linkbtn start-gate-secondary-link" onClick={() => void beginGoogle()} disabled={busy}>Continue with Google instead</button>
              </div>
            </div>
          </>
        )}

        {configOpen && !opening ? (
          <form className="start-gate-config" onSubmit={(e) => void saveConfigAndSignIn(e)} autoComplete="off">
            <div className="start-gate-config-head">
              <b>Configure Google / Firebase sign-in</b>
              <button type="button" className="start-gate-linkbtn muted" onClick={() => { setConfigOpen(false); setError(""); setGoogleOpen(false); }}>Close</button>
            </div>
            <div className="start-gate-config-grid">
              <label>
                <span>Google OAuth Client ID</span>
                <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" disabled={savingConfig} />
              </label>
              <label>
                <span>Firebase Project ID</span>
                <input value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="my-ionity-fusion" disabled={savingConfig} />
              </label>
              <label>
                <span>OAuth Client Secret{status?.has_client_secret ? " (saved)" : ""}</span>
                <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={status?.has_client_secret ? "Saved in encrypted vault — leave blank to keep" : "GOCSPX-…"} disabled={savingConfig} />
              </label>
              <label>
                <span>Firebase Web API Key{status?.has_firebase_api_key ? " (saved)" : ""}</span>
                <input type="password" value={firebaseKey} onChange={(e) => setFirebaseKey(e.target.value)} placeholder={status?.has_firebase_api_key ? "Saved in encrypted vault — leave blank to keep" : "AIza…"} disabled={savingConfig} />
              </label>
            </div>
            <div className="start-gate-config-foot">
              <span className="start-gate-config-note">Encrypted in your local vault. Google Cloud → OAuth desktop client; Firebase → Authentication → Google + Web API key.</span>
              <div className="row gap-6">
                <button type="button" className="start-gate-offline" onClick={onConfigure}>Full guide</button>
                <button type="submit" className="start-gate-save" disabled={savingConfig || busy}>{savingConfig ? <span className="spinner dark" /> : null} Save &amp; sign in</button>
              </div>
            </div>
          </form>
        ) : null}
      </main>

      <footer className="start-gate-foot">
        <span className="start-gate-foot-pill">Local vault encrypted on this PC · Ionity Global (Pty) Ltd</span>
      </footer>
    </div>
  );
}
