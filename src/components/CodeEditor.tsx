import { useEffect, useRef, useState, type FormEvent } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";
import { Check, Sparkles, Wand2, X } from "lucide-react";
import { api } from "../lib/api";
import { Spinner, useToast } from "./ui";

function languageFor(path: string): Extension[] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tsx")) return [javascript({ jsx: true, typescript: true })];
  if (lower.endsWith(".ts")) return [javascript({ typescript: true })];
  if (lower.endsWith(".jsx")) return [javascript({ jsx: true })];
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return [javascript()];
  if (lower.endsWith(".rs")) return [rust()];
  if (lower.endsWith(".py")) return [python()];
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".svg")) return [html()];
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return [css()];
  if (lower.endsWith(".json")) return [json()];
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return [markdown()];
  return [];
}

export function CodeEditor({
  filePath,
  value,
  onChange,
  onSave,
}: {
  filePath: string;
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
}) {
  const toast = useToast();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  const [inlineOpen, setInlineOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [proposal, setProposal] = useState<{ from: number; to: number; original: string; replacement: string } | null>(null);
  const proposalRef = useRef(proposal);
  proposalRef.current = proposal;
  const runAiRef = useRef<(promptText: string) => void>(() => {});
  const acceptRef = useRef<() => void>(() => {});

  const isDark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        highlightSelectionMatches(),
        ...languageFor(filePath),
        isDark ? oneDark : syntaxHighlighting(defaultHighlightStyle),
        keymap.of([
          // Tab accepts an active AI/FIM proposal; otherwise it falls through to indentWithTab.
          {
            key: "Tab",
            run: () => {
              if (!proposalRef.current) return false;
              acceptRef.current();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current();
              return true;
            },
          },
          {
            key: "Mod-i",
            run: () => {
              setInlineOpen(true);
              setProposal(null);
              return true;
            },
          },
          {
            key: "Alt-Space",
            run: () => {
              runAiRef.current("");
              return true;
            },
          },
          {
            key: "Ctrl-Space",
            run: () => {
              runAiRef.current("");
              return true;
            },
          },
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.theme({
          "&": { height: "100%", minHeight: "380px", fontSize: "12.5px", fontFamily: "'JetBrains Mono', Consolas, monospace" },
          ".cm-scroller": { overflow: "auto", maxHeight: "560px" },
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [filePath, isDark]);

  // Keep external reloads synced when switching content on same path.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  const runAiAssist = async (promptText: string) => {
    const view = viewRef.current;
    if (!view || aiBusy) return;
    const sel = view.state.selection.main;
    const doc = view.state.doc.toString();
    const from = sel.from;
    const to = sel.to;
    const selectedText = doc.slice(from, to);
    const prefix = doc.slice(Math.max(0, from - 2000), from);
    const suffix = doc.slice(to, Math.min(doc.length, to + 1400));
    setAiBusy(true);
    try {
      const replacement = await api.inlineAiAssist(filePath, selectedText, prefix, suffix, promptText);
      if (!replacement.trim()) {
        toast("info", "AI returned no code changes.");
        return;
      }
      setProposal({ from, to, original: selectedText, replacement });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setAiBusy(false);
    }
  };

  const submitInline = (e: FormEvent) => {
    e.preventDefault();
    void runAiAssist(instruction);
  };

  const acceptProposal = () => {
    const view = viewRef.current;
    if (!view || !proposal) return;
    view.dispatch({ changes: { from: proposal.from, to: proposal.to, insert: proposal.replacement } });
    setProposal(null);
    setInlineOpen(false);
    setInstruction("");
    toast("success", "Proposed edit applied - press Ctrl+S to save.");
  };
  runAiRef.current = (promptText: string) => { void runAiAssist(promptText); };
  acceptRef.current = acceptProposal;

  return (
    <div className="cm-shell">
      <div className="cm-toolbar">
        <span className="small muted mono">{filePath}</span>
        <div className="row gap-6">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => { setInlineOpen((v) => !v); setProposal(null); }} title="Inline AI edit (Ctrl+I)">
            <Sparkles size={12} /> Inline AI <kbd>Ctrl+I</kbd>
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runAiAssist("")} disabled={aiBusy} title="FIM completion at cursor: local models get a fast local fill-in-the-middle request; otherwise the configured model completes. Ctrl+Space or Alt+Space; Tab accepts a proposal.">
            {aiBusy ? <span className="spinner" /> : <Wand2 size={12} />} Complete (FIM) <kbd>Alt+Space</kbd>
          </button>
        </div>
      </div>

      {inlineOpen ? (
        <form className="cm-inline-bar" onSubmit={submitInline}>
          <Sparkles size={14} color="var(--brand)" />
          <input
            className="input grow"
            style={{ padding: "5px 9px", fontSize: 12 }}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Describe edit for selected code (e.g. add error handling, convert to async)…"
            autoFocus
            disabled={aiBusy}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={aiBusy || !instruction.trim()}>
            {aiBusy ? <Spinner /> : "Generate"}
          </button>
          <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => { setInlineOpen(false); setProposal(null); }}>
            <X size={13} />
          </button>
        </form>
      ) : null}

      {proposal ? (
        <div className="cm-proposal">
          <div className="row-between mb-6" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <b style={{ fontSize: 12 }}>Diff review · approval gate <span className="badge" style={{ marginLeft: 4, fontWeight: 600 }}>not applied yet</span></b>
            <div className="row gap-6">
              <button type="button" className="btn btn-primary btn-sm" onClick={acceptProposal} title="Apply this proposed edit to the editor buffer (press Ctrl+S to save)"><Check size={12} /> Accept edit</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setProposal(null)} title="Discard the proposal; the file is unchanged"><X size={12} /> Reject</button>
            </div>
          </div>
          {proposal.original ? <div className="cm-prop-label">Remove / replace</div> : null}
          {proposal.original ? <pre className="cm-prop-del">{proposal.original.split("\n").map((l) => `- ${l}`).join("\n")}</pre> : <div className="cm-prop-label">Insert at cursor</div>}
          <div className="cm-prop-label">Proposed replacement</div>
          <pre className="cm-prop-add">{proposal.replacement.split("\n").map((l) => `+ ${l}`).join("\n")}</pre>
        </div>
      ) : null}

      <div className="cm-host" ref={hostRef} />
    </div>
  );
}
