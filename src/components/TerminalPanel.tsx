import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Plus, SquareTerminal, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import type { PtyInfo } from "../lib/types";
import { cls } from "../lib/format";
import { useToast } from "./ui";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function TerminalPanel({ cwd }: { cwd?: string | null }) {
  const toast = useToast();
  const [tabs, setTabs] = useState<PtyInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [spawning, setSpawning] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termsRef = useRef<Map<string, { term: XTerm; fit: FitAddon; el: HTMLDivElement }>>(new Map());

  const mountTerminal = (info: PtyInfo) => {
    const host = hostRef.current;
    if (!host || termsRef.current.has(info.id)) return;
    const el = document.createElement("div");
    el.className = "pty-pane";
    host.appendChild(el);
    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "'JetBrains Mono', Consolas, monospace",
      fontSize: 12.5,
      lineHeight: 1.35,
      theme: {
        background: "#071022",
        foreground: "#e2e8f0",
        cursor: "#38bdf8",
        selectionBackground: "rgba(56, 189, 248, 0.28)",
        black: "#0f172a",
        blue: "#3b82f6",
        cyan: "#22d3ee",
        green: "#34d399",
        magenta: "#c084fc",
        red: "#f87171",
        yellow: "#fbbf24",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    window.requestAnimationFrame(() => {
      try {
        fit.fit();
        void api.ptyResize(info.id, term.cols, term.rows).catch(() => {});
      } catch {
        /* ignore initial fit */
      }
    });
    term.onData((data) => {
      void api.ptyWrite(info.id, data).catch(() => {});
    });
    termsRef.current.set(info.id, { term, fit, el });
  };

  const spawnTab = async () => {
    if (!isTauri() || spawning) return;
    setSpawning(true);
    try {
      const info = await api.ptySpawn(96, 22, cwd ?? null, null);
      setTabs((prev) => [...prev, info]);
      setActiveId(info.id);
      window.setTimeout(() => mountTerminal(info), 30);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSpawning(false);
    }
  };

  const closeTab = async (id: string) => {
    await api.ptyKill(id).catch(() => {});
    const inst = termsRef.current.get(id);
    if (inst) {
      inst.term.dispose();
      inst.el.remove();
      termsRef.current.delete(id);
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
      return next;
    });
  };

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    listen<{ id: string; data: string; closed: boolean }>("pty-data", (ev) => {
      const { id, data, closed } = ev.payload;
      const inst = termsRef.current.get(id);
      if (inst && data) inst.term.write(data);
      if (inst && closed) inst.term.write("\r\n\x1b[90m[process exited]\x1b[0m\r\n");
    }).then((fn) => { unlisten = fn; }).catch(() => {});

    // Attach existing PTY sessions or auto-spawn one live terminal.
    api.ptyList()
      .then((list) => {
        if (list.length > 0) {
          setTabs(list);
          setActiveId(list[0].id);
          window.setTimeout(() => list.forEach(mountTerminal), 40);
        } else {
          void spawnTab();
        }
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Show only the active terminal pane and keep fit synced on resize.
  useEffect(() => {
    termsRef.current.forEach((inst, id) => {
      const visible = id === activeId;
      inst.el.style.display = visible ? "block" : "none";
      if (visible) {
        window.requestAnimationFrame(() => {
          try {
            inst.fit.fit();
            inst.term.focus();
            void api.ptyResize(id, inst.term.cols, inst.term.rows).catch(() => {});
          } catch {
            /* ignore */
          }
        });
      }
    });
  }, [activeId, tabs.length]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!activeId) return;
      const inst = termsRef.current.get(activeId);
      if (!inst) return;
      try {
        inst.fit.fit();
        void api.ptyResize(activeId, inst.term.cols, inst.term.rows).catch(() => {});
      } catch {
        /* ignore */
      }
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, [activeId]);

  const clearActive = () => {
    if (!activeId) return;
    termsRef.current.get(activeId)?.term.clear();
  };

  return (
    <div className="pty-shell">
      <div className="pty-bar">
        <div className="pty-tabs">
          {tabs.map((t, i) => (
            <button key={t.id} type="button" className={cls("pty-tab", activeId === t.id && "active")} onClick={() => setActiveId(t.id)} title={t.cwd}>
              <SquareTerminal size={12} />
              <span>{t.title || `Shell ${i + 1}`}</span>
              <span className="pty-tab-x" onClick={(e) => { e.stopPropagation(); void closeTab(t.id); }}><X size={11} /></span>
            </button>
          ))}
        </div>
        <div className="row gap-6" style={{ flex: "none" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearActive} title="Clear screen"><Trash2 size={12} /></button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => void spawnTab()} disabled={spawning} title="New interactive terminal">
            <Plus size={12} /> New shell
          </button>
        </div>
      </div>
      <div className="pty-host" ref={hostRef} />
    </div>
  );
}
