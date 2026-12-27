import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Boxes, Compass, HelpCircle, MessageSquare, PlayCircle, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";

/** Always-available help: floating assistant button, replayable guided tour, setup assistant
 *  and a persistent Back control so clicking a setting never strands you. */
export function FloatingAssistant({
  canGoBack,
  backLabel,
  onBack,
  onStartTour,
  onOpenSetup,
  onAskAedi,
}: {
  canGoBack: boolean;
  backLabel: string;
  onBack: () => void;
  onStartTour: () => void;
  onOpenSetup: () => void;
  onAskAedi: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (fn: () => void) => { setOpen(false); fn(); };

  return (
    <>
      {canGoBack ? (
        <button
          type="button"
          className="floating-back"
          onClick={onBack}
          title={backLabel ? `Go back to ${backLabel}` : "Go back to the previous page"}
          aria-label={backLabel ? `Go back to ${backLabel}` : "Go back"}
        >
          <ArrowLeft size={15} />
          <span>Back{backLabel ? ` to ${backLabel}` : ""}</span>
        </button>
      ) : null}

      <div className="floating-assist" ref={rootRef}>
        {open ? (
          <div className="floating-assist-menu" role="menu" aria-label="Help and assistance">
            <div className="floating-assist-head">
              <div>
                <b>Need a hand?</b>
                <small>Guides, setup and shortcuts</small>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close help menu"><X size={15} /></button>
            </div>
            <button type="button" role="menuitem" className="floating-assist-item" onClick={() => run(onStartTour)}>
              <span className="fa-ico tone-violet"><PlayCircle size={16} /></span>
              <span><b>Guided tour</b><small>On-screen clicker walks you through every page</small></span>
            </button>
            <button type="button" role="menuitem" className="floating-assist-item" onClick={() => run(onOpenSetup)}>
              <span className="fa-ico tone-blue"><Compass size={16} /></span>
              <span><b>Setup assistant</b><small>Folder, AI provider, OCR, Google backup and guardrails</small></span>
            </button>
            <button type="button" role="menuitem" className="floating-assist-item" onClick={() => run(onAskAedi)}>
              <span className="fa-ico tone-green"><MessageSquare size={16} /></span>
              <span><b>Ask AEDi</b><small>Open Chat with the assistant</small></span>
            </button>
            <button type="button" role="menuitem" className="floating-assist-item" onClick={() => { setOpen(false); void api.openExternal("https://mcp.ionity.co.za/").catch(() => {}); }}>
              <span className="fa-ico tone-cyan"><Boxes size={16} /></span>
              <span><b>MCP Hub</b><small>mcp.ionity.co.za &middot; PDFPilot, SEOPilot, Scope, Sky, NFT, TaxPilot, Scraper</small></span>
            </button>
            <button type="button" role="menuitem" className="floating-assist-item" onClick={() => { setOpen(false); void api.openExternal("https://ai.ionity.co.za/neuro-technology").catch(() => {}); }}>
              <span className="fa-ico tone-amber"><Sparkles size={16} /></span>
              <span><b>INT &amp; Roadmap</b><small>Ionity-Neuro-Technology &middot; ai.ionity.co.za</small></span>
            </button>
            {canGoBack ? (
              <button type="button" role="menuitem" className="floating-assist-item" onClick={() => run(onBack)}>
                <span className="fa-ico tone-slate"><ArrowLeft size={16} /></span>
                <span><b>Go back</b><small>{backLabel ? `Return to ${backLabel}` : "Return to the previous page"}</small></span>
              </button>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          className="floating-assist-btn"
          data-guide="help-fab"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Open help and guided tour"
          title="Help, guided tour and setup assistant"
        >
          {open ? <X size={20} /> : <HelpCircle size={21} />}
          <span className="floating-assist-label">Help</span>
          <span className="floating-assist-ping" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
