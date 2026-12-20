import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ChevronDown,
  CircleAlert,
  Database,
  Eye,
  FolderOpen,
  Globe,
  KeyRound,
  MessageSquare,
  MessagesSquare,
  PanelRight,
  Pencil,
  Plug,
  Plus,
  Search,
  Send,
  Sparkles,
  SquareTerminal,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, ChatMessage, ChatSession, Citation, Dashboard, ToolActivity } from "../lib/types";
import { cls, formatTime, relativeTime, truncate } from "../lib/format";
import { ChatCanvas, type CanvasFileTarget } from "./ChatCanvas";
import { Markdown, Spinner, useToast } from "./ui";

const MODE_LABEL: Record<string, string> = { answer: "Main AI", aedi: "AEDi", agent: "Agent" };

function isAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("/");
}

function joinPath(root: string, relative: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${sep}${relative.replace(/^[\\/]+/, "").replace(/\//g, sep)}`;
}

function toolIcon(kind: string) {
  switch (kind) {
    case "read": return <Eye size={12} />;
    case "edit": return <Pencil size={12} />;
    case "command": return <Terminal size={12} />;
    case "search": return <Search size={12} />;
    case "web": return <Globe size={12} />;
    case "mcp": return <Plug size={12} />;
    default: return <Wrench size={12} />;
  }
}

function toolLabel(kind: string): string {
  switch (kind) {
    case "read": return "Read";
    case "edit": return "Edited";
    case "command": return "Command";
    case "search": return "Searched";
    case "web": return "Web";
    case "mcp": return "Connector";
    default: return "Tool";
  }
}

function ToolStrip({ tools, onOpenFile }: { tools: ToolActivity[]; onOpenFile: (path: string, label?: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (!tools?.length) return null;
  return (
    <div className="msg-tools">
      <div className="msg-tools-head">
        <Wrench size={12} />
        <span>{tools.length} tool call{tools.length === 1 ? "" : "s"} in your workspace</span>
        <button type="button" className="msg-tools-toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide" : "Details"} <ChevronDown size={12} style={{ transform: expanded ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      <div className="tool-chips">
        {tools.map((tool) => {
          const label = tool.path ?? tool.summary ?? tool.title;
          const title = `${tool.tool} · ${tool.status}${tool.abs_path ? `\n${tool.abs_path}` : ""}${tool.command ? `\n$ ${tool.command}` : ""}`;
          return tool.abs_path ? (
            <button key={tool.id} type="button" className="tool-chip link" title={title} onClick={() => onOpenFile(tool.abs_path!, tool.path ?? tool.title)}>
              {toolIcon(tool.kind)}<span>{truncate(label, 42)}</span>
            </button>
          ) : (
            <span key={tool.id} className="tool-chip" title={title}>
              {toolIcon(tool.kind)}<span>{truncate(label, 42)}</span>
            </span>
          );
        })}
      </div>
      {expanded ? (
        <div className="tool-detail-list">
          {tools.map((tool) => (
            <div key={`${tool.id}-detail`} className="tool-detail-row">
              <div className="tool-detail-top">
                <b>{toolLabel(tool.kind)}</b>
                <span className="mono">{tool.tool}</span>
                <span className={cls("badge", tool.status === "completed" ? "badge-green" : "badge-amber")}>{tool.status}</span>
              </div>
              {tool.command ? <div className="tool-detail-path mono">$ {tool.command}</div> : null}
              {tool.abs_path ? <div className="tool-detail-path mono">{tool.abs_path}</div> : null}
              {tool.output_preview ? <pre className="tool-detail-output">{tool.output_preview}</pre> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Chat({
  bootstrap,
  dashboard,
  draft,
  onDraftConsumed,
  onOpenSettings,
  onOpenFolder,
  onRefresh,
}: {
  bootstrap: Bootstrap;
  dashboard: Dashboard;
  draft: string;
  onDraftConsumed: () => void;
  onOpenSettings: () => void;
  onOpenFolder: () => void;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<"answer" | "aedi" | "agent">("answer");
  const [useRag, setUseRag] = useState(true);
  const [pendingMode, setPendingMode] = useState<"answer" | "aedi" | "agent">("answer");
  const [feedback, setFeedback] = useState<Record<string, "up" | "down" | "busy">>({});
  const [convsOpen, setConvsOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState<boolean>(() => localStorage.getItem("fusion.canvas") !== "0");
  const [canvasFile, setCanvasFile] = useState<CanvasFileTarget | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const active = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);
  const workspace = dashboard.workspace;
  const engineReady = dashboard.engine.available;
  const agentAvailable = engineReady && !!workspace;

  const sortChats = (list: ChatSession[]) => [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const list = sortChats(await api.listChats());
        if (cancelled) return;
        if (!list.length) {
          const chat = await api.newChat();
          if (cancelled) return;
          setChats([chat]);
          setActiveId(chat.id);
        } else {
          setChats(list);
          setActiveId(list[0].id);
          await api.selectChat(list[0].id).catch(() => {});
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (draft) {
      setMessage(draft);
      onDraftConsumed();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [draft, onDraftConsumed]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [active?.messages.length, sending, activeId]);

  useEffect(() => {
    if (mode === "agent" && !agentAvailable) setMode("answer");
  }, [agentAvailable, mode]);

  const resizeInput = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  };

  const openCanvasFile = useCallback((path: string, label?: string) => {
    setCanvasFile({ path, label, nonce: Date.now() + Math.random() });
    setCanvasOpen(true);
    localStorage.setItem("fusion.canvas", "1");
  }, []);

  const toggleCanvas = () => {
    setCanvasOpen((prev) => {
      const next = !prev;
      localStorage.setItem("fusion.canvas", next ? "1" : "0");
      return next;
    });
  };

  const newChat = async () => {
    if (sending) return;
    try {
      const chat = await api.newChat();
      setChats((prev) => sortChats([chat, ...prev.filter((c) => c.id !== chat.id)]));
      setActiveId(chat.id);
      setError("");
      setMessage("");
      setConvsOpen(false);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const selectChat = async (id: string) => {
    if (sending || id === activeId) { setConvsOpen(false); return; }
    setActiveId(id);
    setError("");
    setConvsOpen(false);
    try {
      await api.selectChat(id);
    } catch {
      /* selection is best-effort; the next send re-selects server-side by id */
    }
  };

  const removeChat = async (id: string) => {
    if (sending) return;
    const target = chats.find((c) => c.id === id);
    if (!window.confirm(`Delete “${target?.title ?? "this conversation"}”? Its messages are removed from the encrypted vault; .ionity.ai log entries are kept.`)) return;
    try {
      const remaining = sortChats(await api.deleteChat(id));
      if (!remaining.length) {
        const chat = await api.newChat();
        setChats([chat]);
        setActiveId(chat.id);
      } else {
        setChats(remaining);
        if (id === activeId) {
          setActiveId(remaining[0].id);
          await api.selectChat(remaining[0].id).catch(() => {});
        }
      }
      await onRefresh();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const send = async (override?: string) => {
    const text = (override ?? message).trim();
    if (!text || sending || !activeId) return;
    if (mode === "agent" && !agentAvailable) {
      setError(workspace ? "The local engine is not available. Check Settings → Agent." : "Open a workspace before using Agent mode.");
      return;
    }
    // The OpenCode engine runs every mode. Answer is read-only; AEDi (with a workspace) and Agent
    // use tools and follow the Strict / Balanced / Speedy permission mode.
    const usesTools = mode === "agent" || (mode === "aedi" && !!workspace);
    let approved = false;
    if (usesTools) {
      const perm = bootstrap.settings.agent_permission_mode || "balanced";
      const scope = "file edits, shell commands and MCP/connector tools in this workspace and any granted drives/folders";
      if (perm === "speedy") {
        approved = true;
      } else if (perm === "balanced") {
        if (!window.confirm(`Allow ${mode === "agent" ? "Agent" : "AEDi"} to use tools for this run?\n\nBalanced mode asks before critical actions: ${scope}. Choose Cancel to keep everything read-only.`)) return;
        approved = true;
      } else {
        if (!window.confirm(`Strict mode: tools will not be auto-approved.\n\nContinue?\n\nTool calls that need permission may be refused.`)) return;
        approved = false;
      }
    }
    setSending(true);
    setError("");
    setPendingMode(mode);
    setMessage("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    // Optimistically show the user's message immediately.
    setChats((prev) => prev.map((c) => c.id === activeId ? {
      ...c,
      title: c.title === "New conversation" || !c.title ? truncate(text.split(/\s+/).join(" "), 56) : c.title,
      updated_at: new Date().toISOString(),
      messages: [...c.messages, { id: `local-${Date.now()}`, role: "user", content: text, created_at: new Date().toISOString(), citations: [], mode, tools: [] }],
    } : c));
    try {
      const result = await api.sendChat(activeId, text, mode, useRag, approved);
      setChats((prev) => sortChats([result.session, ...prev.filter((c) => c.id !== result.session.id)]));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      try {
        const fresh = sortChats(await api.listChats());
        setChats(fresh);
      } catch {
        /* keep optimistic state if reload fails */
      }
    } finally {
      setSending(false);
    }
  };

  const giveFeedback = async (msgId: string, rating: "up" | "down") => {
    let note: string | null = null;
    if (rating === "down") note = window.prompt("What should AEDi do differently next time? (optional)") ?? "";
    setFeedback((prev) => ({ ...prev, [msgId]: "busy" }));
    try {
      const status = await api.recordFeedback(msgId, rating, note);
      setFeedback((prev) => ({ ...prev, [msgId]: rating }));
      toast(
        "success",
        `AEDi learned from your feedback · RAG blend ${Math.round(status.vector_weight * 100)}% vector / ${Math.round(status.keyword_weight * 100)}% keyword · ${status.examples} stripped example${status.examples === 1 ? "" : "s"} in ml/ and the learning-profile memory.`,
      );
      await onRefresh();
    } catch (err) {
      setFeedback((prev) => { const next = { ...prev }; delete next[msgId]; return next; });
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const suggestions = workspace
    ? [
      "Open the key files and explain what this project does.",
      "Find where authentication is implemented and show me the exact files.",
      "Run git status and summarise what changed.",
      "Create a short onboarding note for this folder.",
    ]
    : ["How does .ionity.ai memory work?", "How is my vault secured?", "What can MCP connectors do?", "Draft a secure release checklist."];

  const citationLocalPath = (citation: Citation): string | null => {
    if (!citation.path || !workspace) return null;
    if (citation.kind === "note" && citation.path === ".ionity.ai") {
      return workspace.note_path || joinPath(workspace.path, ".ionity.ai");
    }
    if (citation.kind === "file" || citation.kind === "doc") {
      return isAbsolutePath(citation.path) ? citation.path : joinPath(workspace.path, citation.path);
    }
    return null;
  };

  const renderCitations = (citations: Citation[]) => {
    if (!citations.length) return null;
    return (
      <div className="citations">
        {citations.map((c, idx) => {
          const localPath = citationLocalPath(c);
          const label = `${c.title}${c.path && c.path !== ".ionity.ai" ? ` · ${c.path}` : ""}`;
          const tip = `${c.title}${c.path ? ` · ${c.path}` : ""} · score ${c.score.toFixed(2)}${localPath ? "\nClick to open in Canvas" : ""}`;
          return localPath ? (
            <button type="button" className="citation clickable" key={`${c.label}-${idx}`} title={tip} onClick={() => openCanvasFile(localPath, c.path ?? c.title)}>
              <b>{c.label}</b><span>{label}</span>
            </button>
          ) : (
            <span className="citation" key={`${c.label}-${idx}`} title={tip}>
              <b>{c.label}</b><span>{label}</span>
            </span>
          );
        })}
      </div>
    );
  };

  const renderMessage = (msg: ChatMessage) => {
    if (msg.role === "user") {
      return (
        <div key={msg.id} className="cm-row user">
          <div className="cm-user-wrap">
            <div className="cm-user-bubble">{msg.content}</div>
            <div className="cm-time">{formatTime(msg.created_at)}</div>
          </div>
        </div>
      );
    }
    return (
      <div key={msg.id} className="cm-row assistant">
        <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
        <div className="cm-main">
          <div className="cm-meta">
            <span className="cm-mode">{MODE_LABEL[msg.mode] ?? "Main AI"}</span>
            <span className="cm-time">{formatTime(msg.created_at)}</span>
          </div>
          <div className="cm-bubble">
            <Markdown content={msg.content} />
          </div>
          <ToolStrip tools={msg.tools ?? []} onOpenFile={openCanvasFile} />
          {renderCitations(msg.citations ?? [])}
          <div className="feedback-row">
            <span className="small muted">Help AEDi learn:</span>
            <button type="button" className={cls("feedback-btn", feedback[msg.id] === "up" && "active")} title="Helpful — tune retrieval toward these sources" onClick={() => void giveFeedback(msg.id, "up")} disabled={feedback[msg.id] === "busy"}>
              {feedback[msg.id] === "busy" ? <span className="spinner" style={{ width: 11, height: 11, borderWidth: 1.5 }} /> : <ThumbsUp size={12} />} Helpful
            </button>
            <button type="button" className={cls("feedback-btn", feedback[msg.id] === "down" && "active down")} title="Not helpful — demote these sources and learn from your note" onClick={() => void giveFeedback(msg.id, "down")} disabled={feedback[msg.id] === "busy"}>
              <ThumbsDown size={12} /> Not helpful
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={cls("chat-page-v2", canvasOpen && "canvas-open")}>
      <section className="chat-main">
        <header className="chat-top">
          <button type="button" className={cls("chat-top-btn", convsOpen && "active")} onClick={() => setConvsOpen((v) => !v)} title="Conversations">
            <MessagesSquare size={15} /> <span>Chats</span>
            {chats.length > 1 ? <small>{chats.length}</small> : null}
          </button>
          <div className="chat-top-title" title={active?.title ?? ""}>{active?.title || "New conversation"}</div>
          <div className="chat-top-actions">
            <button type="button" className={cls("chat-top-btn", canvasOpen && "active")} onClick={toggleCanvas} title={canvasOpen ? "Hide Canvas" : "Show Canvas: files, images, relations and local CLI"}>
              <PanelRight size={15} /> <span>Canvas</span>
            </button>
          </div>
        </header>

        {convsOpen ? (
          <>
            <div className="chat-popover-backdrop" onClick={() => setConvsOpen(false)} />
            <div className="chat-convs-popover card">
              <div className="chat-list-head">
                <span className="strong" style={{ fontSize: 13 }}>Conversations</span>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => void newChat()} disabled={sending}>
                  <Plus size={14} /> New chat
                </button>
              </div>
              <div className="chat-list">
                {loading ? (
                  <div className="row muted small" style={{ padding: 10 }}><Spinner /> Loading…</div>
                ) : chats.length === 0 ? (
                  <div className="muted small" style={{ padding: 10 }}>No conversations yet.</div>
                ) : (
                  chats.map((chat) => (
                    <div key={chat.id} className={cls("chat-item", chat.id === activeId && "active")} onClick={() => void selectChat(chat.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") void selectChat(chat.id); }}>
                      <MessageSquare size={14} style={{ flex: "none", opacity: 0.7 }} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="ci-title">{chat.title || "New conversation"}</div>
                        <div className="ci-meta">{chat.messages.length} message{chat.messages.length === 1 ? "" : "s"} · {relativeTime(chat.updated_at)}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn ci-del"
                        style={{ width: 24, height: 24 }}
                        title="Delete conversation"
                        onClick={(e) => { e.stopPropagation(); void removeChat(chat.id); }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
              <div className="small muted chat-list-foot">Chats live in your encrypted vault. Every turn and tool call is logged to the folder&apos;s .ionity.ai.</div>
            </div>
          </>
        ) : null}

        <div className="chat-scroll">
          <div className="chat-thread">
            {!active || active.messages.length === 0 ? (
              <div className="chat-empty">
                <div className="ce-icon"><img src="/brand/app-icon-256.png" alt="" /></div>
                <h3>{workspace ? `Ask AEDi about ${workspace.name}` : "Start a conversation with AEDi"}</h3>
                <p>
                  {workspace
                    ? "Answers are grounded in your indexed files, the folder's .ionity.ai memory and your encrypted vault. Open documents yourself and inspect every file, image, relation and local command in the Canvas."
                    : "Open a folder to ground answers in your files and folder notes. Until then AEDi can still use your saved memories and skills."}
                </p>
                <div className="suggestion-grid">
                  {suggestions.map((s) => (
                    <button key={s} type="button" className="suggestion" onClick={() => void send(s)} disabled={sending}>
                      <Sparkles size={14} /> {s}
                    </button>
                  ))}
                </div>
                {!workspace ? (
                  <button type="button" className="btn btn-secondary btn-sm mt-16" onClick={onOpenFolder}><FolderOpen size={14} /> Open a folder</button>
                ) : null}
              </div>
            ) : (
              active.messages.map(renderMessage)
            )}

            {sending ? (
              <div className="cm-row assistant">
                <div className="cm-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
                <div className="cm-main">
                  <div className="cm-bubble">
                    <div className="typing">
                      <span className="typing-dots"><i /><i /><i /></span>
                      {pendingMode === "agent" ? "Agent is working in your workspace…" : pendingMode === "aedi" ? "AEDi is working in your workspace…" : useRag ? "Reading your workspace and thinking…" : "Thinking…"}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            <div ref={endRef} />
          </div>
        </div>

        {error ? (
          <div className="chat-error-wrap">
            <div className="banner error">
              <CircleAlert size={15} />
              <div className="grow">
                <b>That request did not complete.</b> {error}
                {/api key|no api key|provider|401|unauthorized|model|credential|connections|not configured|engine/i.test(error) ? (
                  <div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSettings}><KeyRound size={13} /> Open Connections → AI Providers</button></div>
                ) : null}
              </div>
              <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setError("")} aria-label="Dismiss error"><X size={14} /></button>
            </div>
          </div>
        ) : null}

        <div className="chat-composer-wrap">
          <div className="chat-composer-inner">
            <div className="composer-box">
              <textarea
                ref={inputRef}
                value={message}
                onChange={(e) => { setMessage(e.target.value); resizeInput(); }}
                onKeyDown={onKeyDown}
                placeholder={
                  mode === "agent"
                    ? `Ask Agent to work in ${workspace ? workspace.name : "your workspace"}…`
                    : mode === "aedi"
                      ? "Ask AEDi to inspect, debug or enrich this folder…"
                      : "Ask about this folder, your documents or your code…"
                }
                rows={1}
                disabled={sending || loading}
                aria-label="Message AEDi"
              />
              <div className="composer-tools">
                <div className="segmented" title="Answer = Main AI (read-only tools); AEDi = agent runtime; Agent = full workspace agent.">
                  <button type="button" className={mode === "answer" ? "active" : ""} onClick={() => setMode("answer")} disabled={sending} title="Main AI — answers with workspace files, Fusion context and folder memory (read-only)">
                    <Sparkles size={13} /> Answer
                  </button>
                  <button type="button" className={mode === "aedi" ? "active" : ""} onClick={() => setMode("aedi")} disabled={sending} title="AEDi — agent runtime with workspace tools under your permission mode">
                    <Sparkles size={13} /> AEDi
                  </button>
                  <button type="button" className={mode === "agent" ? "active" : ""} onClick={() => setMode("agent")} disabled={sending || !agentAvailable} title={!agentAvailable ? (workspace ? "Local engine offline" : "Open a workspace first") : "Agent — full workspace tools, MCP connectors and CLI"}>
                    <SquareTerminal size={13} /> Agent
                  </button>
                </div>
                <button type="button" className={cls("tool-toggle", useRag && "active")} onClick={() => setUseRag((v) => !v)} disabled={sending} title="Toggle retrieval-augmented context from indexed files, memory vault, folder note and Ionity Index">
                  <Database size={13} /> {useRag ? "Fusion context on" : "Fusion context off"}
                </button>
                {mode !== "answer" && bootstrap.settings.auto_approve_agent ? <span className="badge badge-amber">Tools auto-approved</span> : null}
                <span className="grow" />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={sending || !message.trim() || loading}>
                  {sending ? <span className="spinner" /> : <Send size={14} />} Send
                </button>
              </div>
            </div>
            <div className="composer-hint">
              <span>Enter to send · Shift+Enter for a new line · Every answer runs on the local engine{canvasOpen ? " · click file chips to open them in the Canvas" : ""}</span>
              <span>AI can be wrong — verify important details.</span>
            </div>
          </div>
        </div>
      </section>

      {canvasOpen ? (
        <ChatCanvas
          workspacePath={workspace?.path ?? null}
          workspaceName={workspace?.name ?? null}
          session={active}
          fileTarget={canvasFile}
          onClose={() => { setCanvasOpen(false); localStorage.setItem("fusion.canvas", "0"); }}
          onOpenFolder={onOpenFolder}
        />
      ) : null}
    </div>
  );
}
