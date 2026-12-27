import { useEffect, useState } from "react";

/** One shared, viewport-aware tooltip for every `?` help dot (`[data-tip].help-q`).
 *  Rendering it at the app root keeps tips readable even inside scroll/overflow containers. */
export function HelpTips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    const show = (el: HTMLElement) => {
      const text = el.getAttribute("data-tip") || "";
      if (!text) return;
      current = el;
      const r = el.getBoundingClientRect();
      const half = Math.min(180, Math.max(120, window.innerWidth / 2 - 14));
      const x = Math.max(half, Math.min(window.innerWidth - half, r.left + r.width / 2));
      const below = r.top < 150;
      setTip({ text, x, y: below ? r.bottom + 10 : r.top - 10, below });
    };
    const hide = () => { current = null; setTip(null); };
    const onOver = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-tip].help-q") as HTMLElement | null;
      if (el) show(el);
      else if (current && !(e.target as HTMLElement | null)?.closest?.("[data-tip].help-q")) hide();
    };
    const onOut = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-tip].help-q");
      if (el && el === current) hide();
    };
    const onFocus = (e: FocusEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-tip].help-q") as HTMLElement | null;
      if (el) show(el);
    };
    const onBlur = () => hide();
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  if (!tip) return null;
  return (
    <div
      className={`global-tip${tip.below ? " below" : ""}`}
      role="tooltip"
      style={{ left: tip.x, top: tip.y }}
    >
      {tip.text}
    </div>
  );
}
