import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, MousePointerClick, Sparkles, X } from "lucide-react";
import type { ViewId } from "../lib/types";

export interface TourStep {
  view?: ViewId;
  selector: string;
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    selector: '[data-guide="help-fab"]',
    title: "This button stays with you",
    body: "The floating Help button follows you on every page. Reopen setup, replay this guided tour, jump back to the previous page, or open the Ionity MCP Hub from here.",
  },
  {
    view: "chat",
    selector: '[data-guide="chat-composer"]',
    title: "Chat with AEDi",
    body: "Paste or drop an image into the chat box. Fusion saves it, inserts an @image1 / @file1 reference into your message, and the AI reads the attachment by that reference.",
  },
  {
    view: "connectors",
    selector: '[data-guide="systems-row"]',
    title: "Ionity systems and relations",
    body: "INT + Roadmap, the MCP Hub at mcp.ionity.co.za, Ionity Index, SEOPilot and Scope are wired in here. Click any tile to open that system.",
  },
  {
    view: "connectors",
    selector: '[data-guide="hub-tabs"]',
    title: "One hub for everything",
    body: "Switch between AI Providers, MCP Tools, CLI Providers, Environment and Index. CLI providers connect your local cloud CLIs to Agent runs.",
  },
  {
    view: "connectors",
    selector: '[data-guide="mcp-tab"]',
    title: "MCP tools and connectors",
    body: "Your Ionity connectors are added automatically. Press the small ? next to a connector's tool count to see every tool discovered in the MCP handshake.",
  },
  {
    view: "settings",
    selector: '[data-guide="settings-tabs"]',
    title: "Settings, cleanly grouped",
    body: "General & storage, AI Nest & training, Vault & privacy, and Google & cloud backup each live in their own tab. Use the floating Back button to return to where you came from.",
  },
  {
    view: "home",
    selector: '[data-guide="nav-home"]',
    title: "You are all set",
    body: "Open the floating Help button any time to replay this tour or reopen the setup assistant. Nothing here is ever more than one click away.",
  },
];

interface Spot {
  top: number;
  left: number;
  width: number;
  height: number;
  found: boolean;
}

export function GuidedTour({
  open,
  onClose,
  onNavigate,
  onOpenSetup,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: ViewId) => void;
  onOpenSetup: () => void;
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const [spot, setSpot] = useState<Spot>({ top: 0, left: 0, width: 0, height: 0, found: false });
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timers = useRef<number[]>([]);

  const step = TOUR_STEPS[stepIndex];

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const measure = useCallback(() => {
    if (!open) return;
    const el = document.querySelector(step.selector) as HTMLElement | null;
    if (!el) {
      setSpot({ top: 0, left: 0, width: 0, height: 0, found: false });
      return;
    }
    const r = el.getBoundingClientRect();
    const inView = r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
    if (!inView) {
      try { el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" }); } catch { /* ignore */ }
    }
    const next: Spot = { top: r.top, left: r.left, width: r.width, height: r.height, found: r.width > 0 && r.height > 0 };
    setSpot(next);
  }, [open, step.selector]);

  // Navigate to the step's view, then wait for the page to render before measuring.
  useEffect(() => {
    if (!open) return;
    clearTimers();
    if (step.view) onNavigate(step.view);
    const delays = step.view ? [140, 360, 700, 1100] : [30, 200, 500];
    setCardPos(null);
    delays.forEach((ms) => timers.current.push(window.setTimeout(measure, ms)));
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stepIndex]);

  // Keep the spotlight glued to the target while the user scrolls or resizes.
  useEffect(() => {
    if (!open) return;
    const onMove = () => {
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setSpot({ top: r.top, left: r.left, width: r.width, height: r.height, found: r.width > 0 && r.height > 0 });
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, step.selector]);

  // Position the tooltip card near the spotlight (below if room, otherwise above).
  useEffect(() => {
    if (!open || !spot.found) { setCardPos(null); return; }
    const card = cardRef.current;
    const cw = card?.offsetWidth ?? 340;
    const ch = card?.offsetHeight ?? 190;
    const gap = 16;
    const margin = 12;
    let left = spot.left + spot.width / 2 - cw / 2;
    left = Math.max(margin, Math.min(window.innerWidth - cw - margin, left));
    let top = spot.top + spot.height + gap;
    if (top + ch > window.innerHeight - margin) {
      top = spot.top - ch - gap;
    }
    if (top < margin) top = Math.max(margin, Math.min(window.innerHeight - ch - margin, spot.top + spot.height / 2 - ch / 2));
    setCardPos({ left, top });
  }, [open, spot]);

  // Keyboard controls.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setStepIndex((i) => (i >= TOUR_STEPS.length - 1 ? i : i + 1));
      if (e.key === "ArrowLeft") setStepIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open) setStepIndex(0);
    else clearTimers();
  }, [open]);

  if (!open) return null;

  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const done = () => { onClose(); };

  return (
    <div className="guide-layer" aria-live="polite">
      {spot.found ? (
        <>
          <div
            className="guide-spot"
            style={{ top: spot.top - 6, left: spot.left - 6, width: spot.width + 12, height: spot.height + 12 }}
            aria-hidden="true"
          />
          <div
            className="guide-pointer"
            key={`ptr-${stepIndex}`}
            style={{ left: spot.left + spot.width / 2, top: spot.top + spot.height / 2 }}
            aria-hidden="true"
          >
            <span className="guide-pointer-ring" />
            <MousePointerClick size={30} strokeWidth={2.4} />
          </div>
        </>
      ) : null}

      <div
        ref={cardRef}
        className="guide-card"
        role="dialog"
        aria-label={`Guided tour step ${stepIndex + 1} of ${TOUR_STEPS.length}`}
        style={cardPos ? { left: cardPos.left, top: cardPos.top } : { left: "50%", top: "50%", transform: "translate(-50%, -50%)" }}
      >
        <div className="guide-card-head">
          <span className="guide-card-eyebrow"><Sparkles size={12} /> Guided tour &middot; {stepIndex + 1} of {TOUR_STEPS.length}</span>
          <button type="button" className="guide-close" onClick={onClose} aria-label="Close guided tour" title="Close tour (Esc)"><X size={15} /></button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="guide-dots" aria-hidden="true">
          {TOUR_STEPS.map((_, i) => <i key={i} className={i === stepIndex ? "on" : i < stepIndex ? "past" : ""} />)}
        </div>
        <div className="guide-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={done} title="Close the tour - the floating Help button stays available">Skip</button>
          {stepIndex === 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onClose(); onOpenSetup(); }} title="Open the full setup assistant">Setup assistant</button>
          ) : null}
          <span className="grow" />
          {stepIndex > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStepIndex((i) => Math.max(0, i - 1))}><ArrowLeft size={13} /> Back</button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => (isLast ? onClose() : setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1)))}
          >
            {isLast ? "Done" : "Next"} {isLast ? null : <ArrowRight size={13} />}
          </button>
        </div>
      </div>
    </div>
  );
}
