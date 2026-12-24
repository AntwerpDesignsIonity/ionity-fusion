// Quiet UI: keeps pages lean by collapsing long helper text into a small "i" dot.
// Hovering/focusing the dot reveals the full explanation (custom tooltip + native title).
// Only non-interactive helper copy is compacted; buttons, links, forms and warnings stay visible.
import { useEffect } from "react";

const STRUCTURAL = ".page-sub, .section-desc, .card-sub, .tr-desc, .field-hint, .hero-sub, .stat-sub, .info-tile, .local-ai-empty, .browser-note-card p, .mh-sub";
const INLINE_SUBS = ".page-sub, .section-desc, .card-sub, .tr-desc, .mh-sub, .small.muted";
const HEADING_SEL = ".page-title, .card-title, .section-title, .tr-title, .mh-title, h1, h2, h3, h4";
const SOFT = ".small.muted";
const BANNERS = ".banner.info";
const ALL = `${STRUCTURAL}, ${SOFT}, ${BANNERS}`;
const EXCLUDE = ".start-gate, .setup-overlay, .auth, .toast, .legal-md, .preview-pre";

function findHostHeading(el: HTMLElement): HTMLElement | null {
  if (!el.matches(INLINE_SUBS)) return null;
  const prev = el.previousElementSibling as HTMLElement | null;
  if (prev && prev.matches(HEADING_SEL)) return prev;
  // Also handle <div class="card-head"><div><div class="card-title">...</div></div></div> followed by .section-desc
  if (prev) {
    const nested = prev.querySelector<HTMLElement>(HEADING_SEL);
    if (nested && !nested.closest(".quiet-compact")) return nested;
  }
  return null;
}

function cleanText(el: Element): string {
  return (el.textContent || "").replace(/\s+/g, " ").trim();
}

function minLength(el: Element): number {
  if (el.matches(SOFT)) return 55;
  if (el.matches(BANNERS)) return 30;
  if (el.matches(".info-tile")) return 34;
  if (el.matches(".local-ai-empty")) return 50;
  if (el.matches(".browser-note-card p")) return 40;
  return 28;
}

export function useQuietUi() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    let scheduled = false;

    const process = () => {
      scheduled = false;
      const nodes = document.querySelectorAll<HTMLElement>(ALL);
      nodes.forEach((el) => {
        if (el.closest(EXCLUDE)) return;
        if (el.closest(".quiet-compact") && !el.classList.contains("quiet-compact")) return;
        // Never compact anything that contains a control or form element.
        if (el.querySelector("button, a, input, select, textarea, label, [role='button']")) return;
        const text = cleanText(el);
        const already = el.classList.contains("quiet-compact");
        const host = findHostHeading(el);
        if (text.length < minLength(el)) {
          if (already || el.classList.contains("quiet-inline-hidden")) {
            el.classList.remove("quiet-compact", "quiet-inline-hidden");
            el.removeAttribute("data-tip");
            if (el.getAttribute("title") === el.getAttribute("data-quiet-old-title") || !el.getAttribute("data-quiet-old-title")) {
              el.removeAttribute("title");
            }
            el.removeAttribute("aria-label");
          }
          if (host && host.classList.contains("has-quiet-tip") && host.getAttribute("data-quiet-src") === el.className) {
            host.classList.remove("has-quiet-tip");
            host.removeAttribute("data-tip");
            host.removeAttribute("data-quiet-src");
          }
          return;
        }
        // Attach the info dot inline next to the heading so it never takes an extra vertical row.
        if (host) {
          el.classList.remove("quiet-compact");
          el.classList.add("quiet-inline-hidden");
          if (host.getAttribute("data-tip") !== text) {
            host.classList.add("has-quiet-tip");
            host.setAttribute("data-tip", text);
            host.setAttribute("data-quiet-src", el.className);
            if (!host.getAttribute("title")) host.setAttribute("title", text);
          }
          return;
        }
        if (already) {
          if (el.getAttribute("data-tip") !== text) {
            el.setAttribute("data-tip", text);
            el.setAttribute("title", text);
          }
          return;
        }
        // Preserve an existing explicit title (if any) before replacing it with the full helper text.
        const existingTitle = el.getAttribute("title");
        if (existingTitle && !el.hasAttribute("data-quiet-old-title")) el.setAttribute("data-quiet-old-title", existingTitle);
        el.classList.add("quiet-compact");
        el.setAttribute("data-tip", text);
        el.setAttribute("title", text);
        el.setAttribute("aria-label", text);
      });
    };

    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(process);
    };

    process();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
}
