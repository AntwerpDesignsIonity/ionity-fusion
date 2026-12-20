import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  CircleAlert,
  Database,
  FolderOpen,
  KeyRound,
  MessageSquarePlus,
  Plus,
  Send,
  Settings2,
  Sparkles,
  SquareTerminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { Bootstrap, ChatSession, Citation, Dashboard } from "../lib/types";
import { cls, formatTime, relativeTime, truncate } from "../lib/format";
import { EmptyState, Markdown, Spinner, useToast } from "./ui";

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
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const active = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);
  const workspace = dashboard.workspace;
  const engineReady = dashboard.engine.available;
  const agentAvailable = engineReady && !!workspace;

  const sortChats = (list: ChatSession[]) => [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const loadChats = useCallback(async (preferId?: string) => {
    const list = sortChats(await api.listChats());
    if (!list.length) {
      const chat = await api.newChat();
      setChats([chat]);
      setActiveId(chat.id);
      return;
    }
    setChats(list);
    const preferred = preferId && list.some((c) => c.id === preferId) ? preferId : list[0].id;
    const selected = preferred === activeId ? list.find((c) => c.id === preferred) : await api.selectChat(preferred);
    setActiveId(preferred);
    if (selected && !list.some((c) => c.id === selected.id)) setChats(sortChats([selected, ...list]));
  }, [activeId]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  };

  const newChat = async () => {
    if (sending) return;
    try {
      const chat = await api.newChat();
      setChats((prev) => sortChats([chat, ...prev.filter((c) => c.id !== chat.id)]));
      setActiveId(chat.id);
      setError("");
      setMessage("");
      window.setTimeout(() => inputRef.current?.focus(), 60);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const selectChat = async (id: string) => {
    if (sending || id === activeId) return;
    setActiveId(id);
    setError("");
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
      setError(workspace ? "The OpenCode engine is not available. Check Settings → Agent." : "Open a workspace before using the OpenCode agent.");
      return;
    }
    let approved = false;
    if (mode === "agent") {
      const perm = bootstrap.settings.agent_permission_mode || "balanced";
      if (perm === "speedy") {
        approved = true;
      } else if (perm === "balanced") {
        if (!window.confirm("Allow AEDi Agent to use tools for this run?\n\nBalanced mode asks before critical actions: file edits, shell commands and MCP/connector tools in this workspace and any granted drives/folders. Choose Cancel to keep everything read-only.")) return;
        approved = true;
      } else {
        if (!window.confirm("Strict mode: the agent will not auto-approve tools.\n\nContinue? Tool calls that need permission may be refused.")) return;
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
      messages: [...c.messages, { id: `local-${Date.now()}`, role: "user", content: text, created_at: new Date().toISOString(), citations: [], mode }],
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
    ? ["What is alive in this folder?", "Summarise the most important files here.", "What changed most recently?", "What should I know before I start?"]
    : ["How does .ionity.ai memory work?", "How is my vault secured?", "What can MCP connectors do?", "Draft a secure release checklist."];

  const renderCitations = (citations: Citation[]) => {
    if (!citations.length) return null;
    return (
      <div className="citations">
        {citations.map((c, idx) => (
          <span className="citation" key={`${c.label}-${idx}`} title={`${c.title}${c.path ? ` · ${c.path}` : ""} · score ${c.score}`}>
            <b>{c.label}</b>
            <span>{c.title}{c.path && c.path !== ".ionity.ai" ? ` · ${c.path}` : ""}</span>
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="page chat-page fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow"><Sparkles size={13} /> Chat with AEDi</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>Grounded in your folders. Honest about the rest.</h1>
          <p className="page-sub">Answer mode uses hybrid RAG plus your configured model. Agent mode hands the task to the bundled OpenCode engine in {workspace ? <b>{workspace.name}</b> : "your workspace"} with skills and connectors attached.</p>
        </div>
        <div className="row gap-8" style={{ flex: "none" }}>
          <span className="badge badge-blue"><Database size={11} /> {bootstrap.settings.embedding.engine === "ollama" ? `Ollama embeddings` : "Hybrid RAG"}</span>
          <span className={cls("badge", engineReady ? "badge-green" : "badge-amber")}><SquareTerminal size={11} /> {engineReady ? "OpenCode ready" : "Engine offline"}</span>
        </div>
      </div>

      <div className="chat-layout">
        <div className="card chat-list-card">
          <div className="chat-list-head">
            <span className="strong" style={{ fontSize: 12.5 }}>Conversations</span>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => void newChat()} disabled={sending}>
              <Plus size={14} /> New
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
                  <div className="grow">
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
          <div style={{ padding: "10px 12px", borderTop: "1px solid var(--line)" }} className="small muted">
            Chats are stored in your encrypted vault. Each turn is logged to the folder's <span className="mono">.ionity.ai</span>.
          </div>
        </div>

        <div className="card chat-card">
          <div className="chat-head">
            <div className="ch-title">{active?.title || "New conversation"}</div>
            {active && active.messages.length > 0 ? <span className="badge">{active.messages.length} messages</span> : null}
            <span className="badge badge-blue"><Sparkles size={11} /> {mode === "answer" ? "Main AI" : mode === "aedi" ? "AEDi agent runtime" : "OpenCode agent"}</span>
          </div>

          <div className="chat-messages">
            {!active || active.messages.length === 0 ? (
              <div className="chat-empty">
                <div className="ce-icon"><img src="/brand/app-icon-256.png" alt="" /></div>
                <h3>{workspace ? `Ask AEDi about ${workspace.name}` : "Start a conversation with AEDi"}</h3>
                <p>
                  {workspace
                    ? "Every answer can draw on your indexed files, the folder's .ionity.ai memory and your encrypted vault — with citations you can check."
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
              active.messages.map((msg) => (
                <div key={msg.id} className={cls("msg", msg.role === "user" ? "user" : "assistant")}>
                  {msg.role === "assistant" ? <div className="msg-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div> : null}
                  <div className="msg-content">
                    {msg.role === "user" ? (
                      <div className="msg-bubble">{msg.content}</div>
                    ) : (
                      <>
                        <div className="row wrap gap-6 mb-8" style={{ marginBottom: 6 }}>
                          <span className={cls("badge", msg.mode === "agent" || msg.mode === "aedi" ? "badge-violet" : "badge-blue")}>
                            {msg.mode === "agent" ? <><SquareTerminal size={11} /> OpenCode agent</> : msg.mode === "aedi" ? <><Sparkles size={11} /> AEDi · agentic pass</> : <><Sparkles size={11} /> Main AI · grounded answer</>}
                          </span>
                        </div>
                        <div className="msg-bubble" style={{ background: "var(--surface-2)" }}>
                          <Markdown content={msg.content} />
                        </div>
                        {renderCitations(msg.citations)}
                        <div className="feedback-row">
                          <span className="small muted">Help AEDi learn:</span>
                          <button type="button" className={cls("feedback-btn", feedback[msg.id] === "up" && "active")} title="Helpful — tune retrieval toward these sources" onClick={() => void giveFeedback(msg.id, "up")} disabled={feedback[msg.id] === "busy"}>
                            {feedback[msg.id] === "busy" ? <span className="spinner" style={{ width: 11, height: 11, borderWidth: 1.5 }} /> : <ThumbsUp size={12} />} Helpful
                          </button>
                          <button type="button" className={cls("feedback-btn", feedback[msg.id] === "down" && "active down")} title="Not helpful — demote these sources and learn from your note" onClick={() => void giveFeedback(msg.id, "down")} disabled={feedback[msg.id] === "busy"}>
                            <ThumbsDown size={12} /> Not helpful
                          </button>
                        </div>
                      </>
                    )}
                    <div className="msg-time">{formatTime(msg.created_at)}</div>
                  </div>
                </div>
              ))
            )}

            {sending ? (
              <div className="msg assistant">
                <div className="msg-avatar"><img src="/brand/app-icon-256.png" alt="AEDi" /></div>
                <div className="msg-content">
                  <div className="msg-bubble">
                    <div className="typing">
                      <span className="typing-dots"><i /><i /><i /></span>
                      {pendingMode === "agent" ? "OpenCode agent is working in your workspace…" : pendingMode === "aedi" ? "AEDi is working on it…" : useRag ? "Retrieving context and thinking…" : "Thinking…"}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            <div ref={endRef} />
          </div>

          {error ? (
            <div style={{ padding: "10px 14px 0" }}>
              <div className="banner error">
                <CircleAlert size={15} />
                <div className="grow">
                  <b>That request did not complete.</b> {error}
                  {/api key|no api key|provider|401|unauthorized|model|credential|connections|not configured/i.test(error) ? (
                    <div className="mt-8"><button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSettings}><KeyRound size={13} /> Open Connections → AI Providers</button></div>
                  ) : null}
                </div>
                <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setError("")} aria-label="Dismiss error"><X size={14} /></button>
              </div>
            </div>
          ) : null}

          <div className="chat-composer">
            <div className="composer-box">
              <textarea
                ref={inputRef}
                value={message}
                onChange={(e) => { setMessage(e.target.value); resizeInput(); }}
                onKeyDown={onKeyDown}
                placeholder={mode === "agent" ? "Describe a task for the OpenCode agent to perform in this workspace…" : "Ask AEDi about this folder, your memory or your code…"}
                rows={1}
                disabled={sending || loading}
                aria-label="Message AEDi"
              />
              <div className="composer-tools">
                <div className="segmented" title="Answer = Main AI; AEDi = agent runtime; Agent = OpenCode workspace agent.">
                  <button type="button" className={mode === "answer" ? "active" : ""} onClick={() => setMode("answer")} disabled={sending} title="Main AI (orchestrator) answers with RAG">
                    <Sparkles size={13} /> Answer
                  </button>
                  <button type="button" className={mode === "aedi" ? "active" : ""} onClick={() => setMode("aedi")} disabled={sending} title="Send this request to AEDi, the agentic runtime (inherits Main AI unless separately assigned)">
                    <Sparkles size={13} /> AEDi
                  </button>
                  <button type="button" className={mode === "agent" ? "active" : ""} onClick={() => setMode("agent")} disabled={sending || !agentAvailable} title={!agentAvailable ? (workspace ? "OpenCode engine offline" : "Open a workspace first") : "Run the OpenCode workspace agent (can use tools and MCP)"}>
                    <SquareTerminal size={13} /> Agent
                  </button>
                </div>
                <button type="button" className={cls("tool-toggle", useRag && "active")} onClick={() => setUseRag((v) => !v)} disabled={sending} title="Toggle retrieval-augmented context from indexed files, memory vault and folder note">
                  <Database size={13} /> {useRag ? "Fusion context on" : "Fusion context off"}
                </button>
                {mode === "agent" && bootstrap.settings.auto_approve_agent ? <span className="badge badge-amber">Tools auto-approved</span> : null}
                <span className="grow" />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={sending || !message.trim() || loading}>
                  {sending ? <span className="spinner" /> : <Send size={14} />} Send
                </button>
              </div>
            </div>
            <div className="composer-hint">
              <span>Enter to send · Shift+Enter for a new line{mode === "agent" && useRag ? " · Fusion context + folder note are injected into the agent prompt" : ""}</span>
              <span>AI can be wrong — verify important details.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
