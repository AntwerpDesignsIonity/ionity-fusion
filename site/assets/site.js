// Ionity Fusion site interactions: pointer-reactive backdrop + magnetic headings.
// Lightweight, no dependencies, respects prefers-reduced-motion.
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
  const hero = document.querySelector(".hero");
  const headings = () => document.querySelectorAll("h1, h2");

  // Split heading text into letter spans once so letters can move subtly with the pointer.
  const splitHeading = (el) => {
    if (el.dataset.split === "1") return;
    const text = el.textContent || "";
    el.textContent = "";
    const words = text.split(/\s+/).filter(Boolean);
    const total = Math.max(1, text.replace(/\s+/g, "").length);
    let index = 0;
    words.forEach((word, wIdx) => {
      const wordEl = document.createElement("span");
      wordEl.className = "mag-word";
      [...word].forEach((ch) => {
        const span = document.createElement("span");
        span.className = "mag-char";
        span.textContent = ch;
        const center = (total - 1) / 2;
        span.style.setProperty("--d", ((index - center) / Math.max(1, center)).toFixed(3));
        index += 1;
        wordEl.appendChild(span);
      });
      el.appendChild(wordEl);
      if (wIdx < words.length - 1) el.appendChild(document.createTextNode(" "));
    });
    el.dataset.split = "1";
  };

  if (!reduce) headings().forEach(splitHeading);

  let targetX = 0, targetY = 0, curX = 0, curY = 0, raf = null, needsSplit = false;
  const tick = () => {
    curX += (targetX - curX) * 0.09;
    curY += (targetY - curY) * 0.09;
    root.style.setProperty("--mx", curX.toFixed(4));
    root.style.setProperty("--my", curY.toFixed(4));
    if (Math.abs(targetX - curX) > 0.0008 || Math.abs(targetY - curY) > 0.0008) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = null;
    }
  };
  const kick = () => { if (!raf && !reduce) raf = requestAnimationFrame(tick); };

  if (!reduce) {
    window.addEventListener("pointermove", (e) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w - 0.5) * 2;
      targetY = (e.clientY / h - 0.5) * 2;
      root.style.setProperty("--px", e.clientX.toFixed(1) + "px");
      root.style.setProperty("--py", e.clientY.toFixed(1) + "px");
      if (hero) {
        const rect = hero.getBoundingClientRect();
        const localX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
        const localY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
        hero.style.setProperty("--hx", Math.max(-1, Math.min(1, localX)).toFixed(3));
        hero.style.setProperty("--hy", Math.max(-1, Math.min(1, localY)).toFixed(3));
      }
      kick();
    }, { passive: true });

    window.addEventListener("pointerdown", (e) => {
      const dot = document.createElement("span");
      dot.className = "cursor-ripple";
      dot.style.left = e.clientX + "px";
      dot.style.top = e.clientY + "px";
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 650);
    }, { passive: true });
  }

  // Reveal sections/cards as they scroll into view.
  if ("IntersectionObserver" in window && !reduce) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("revealed");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    document.querySelectorAll(".feature, .sec-card, .dl-card, .qa-feature, .persona, .agent-card").forEach((el) => {
      el.classList.add("reveal");
      io.observe(el);
    });
  }

  // If new headings are inserted (rare), keep them split too.
  if (!reduce && !finePointer) needsSplit = true;
  void needsSplit;
})();
