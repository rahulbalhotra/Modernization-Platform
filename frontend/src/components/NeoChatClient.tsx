"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  History,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Sparkles,
  Trash2,
  Waypoints,
} from "lucide-react";

interface ThinkingStep {
  kind: "thinking" | "hop" | "cypher" | "schema" | "skill" | "observation";
  title: string;
  detail?: string;
  tool?: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  latencyMs?: number;
  toolsUsed?: string[];
  model?: string;
  steps?: ThinkingStep[];
  reasoning?: string;
}

interface ChatSession {
  threadId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

const STARTER_PROMPTS = [
  "Give me an overview of the application portfolio",
  "Which apps have the highest technical debt ratio?",
  "Which technologies are out of support or expiring soon?",
  "Show active and critical incidents",
];

function renderFormattedText(text: string) {
  return text.split("\n").map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <p key={lineIdx} className={line.trim() === "" ? "h-2" : "leading-relaxed"}>
        {parts.map((part, idx) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return (
              <strong key={idx} className="font-semibold text-zinc-900">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith("`") && part.endsWith("`")) {
            return (
              <code
                key={idx}
                className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-800"
              >
                {part.slice(1, -1)}
              </code>
            );
          }
          return <span key={idx}>{part}</span>;
        })}
      </p>
    );
  });
}

function StepIcon({ kind }: { kind: ThinkingStep["kind"] }) {
  switch (kind) {
    case "hop":
      return <Waypoints className="h-3.5 w-3.5 text-blue-600" />;
    case "cypher":
    case "schema":
      return <Database className="h-3.5 w-3.5 text-teal-600" />;
    case "skill":
      return <BookOpen className="h-3.5 w-3.5 text-violet-600" />;
    case "observation":
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />;
    default:
      return <Brain className="h-3.5 w-3.5 text-amber-600" />;
  }
}

function ThinkingTimeline({
  steps,
  live = false,
}: {
  steps: ThinkingStep[];
  live?: boolean;
}) {
  return (
    <div className="space-y-2">
      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1;
        return (
          <div key={`${idx}-${step.title}`} className="relative flex gap-2.5 pl-1">
            {!isLast && (
              <span
                aria-hidden="true"
                className="absolute left-[10px] top-5 bottom-[-10px] w-px bg-zinc-200"
              />
            )}
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-50 ring-1 ring-zinc-200 ${
                live && isLast ? "animate-pulse" : ""
              }`}
            >
              <StepIcon kind={step.kind} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-zinc-800">{step.title}</p>
              {step.detail && (
                <p
                  className={`mt-0.5 break-words text-[11px] leading-snug text-zinc-500 ${
                    step.kind === "cypher" ? "font-mono text-[10px]" : ""
                  }`}
                >
                  {step.detail}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function NeoChatClient() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>(() => `neo-${Date.now()}`);
  const [showHistory, setShowHistory] = useState(true);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeSteps, setActiveSteps] = useState<ThinkingStep[]>([]);
  const [activeReasoning, setActiveReasoning] = useState("");
  const [activeAnswer, setActiveAnswer] = useState("");
  const [liveDropdownOpen, setLiveDropdownOpen] = useState(true);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [expandedStepsIds, setExpandedStepsIds] = useState<Set<string>>(() => new Set());
  const bottomRef = useRef<HTMLDivElement>(null);
  const reasoningBoxRef = useRef<HTMLPreElement>(null);

  const loadSessions = async () => {
    try {
      const res = await fetch("/api/chat/sessions");
      if (!res.ok) return;
      const data = (await res.json()) as { sessions?: ChatSession[] };
      setSessions(data.sessions ?? []);
    } catch {
      // Ignore if backend is offline
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, activeSteps, activeAnswer]);

  useEffect(() => {
    if (reasoningBoxRef.current) {
      reasoningBoxRef.current.scrollTop = reasoningBoxRef.current.scrollHeight;
    }
  }, [activeReasoning]);

  useEffect(() => {
    if (!loading) return;
    const start = Date.now();
    setElapsedMs(0);
    const id = setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 200);
    return () => clearInterval(id);
  }, [loading]);

  const startNewChat = () => {
    setActiveThreadId(`neo-${Date.now()}`);
    setMessages([]);
  };

  const selectSession = async (threadId: string) => {
    setActiveThreadId(threadId);
    try {
      const res = await fetch(`/api/chat/sessions/${encodeURIComponent(threadId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { messages?: ChatMessage[] };
      setMessages(data.messages ?? []);
    } catch {
      // Ignore
    }
  };

  const deleteSession = async (threadId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await fetch(`/api/chat/sessions/${encodeURIComponent(threadId)}`, {
        method: "DELETE",
      });
      setSessions((prev) => prev.filter((s) => s.threadId !== threadId));
      if (activeThreadId === threadId) {
        startNewChat();
      }
    } catch {
      // Ignore
    }
  };

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || loading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!rawText) setInput("");
    setLoading(true);
    setActiveSteps([]);
    setActiveReasoning("");
    setActiveAnswer("");
    setLiveDropdownOpen(true);

    const capturedSteps: ThinkingStep[] = [];
    let capturedReasoning = "";
    let capturedAnswer = "";
    let finalDone: {
      reply?: string;
      latencyMs?: number;
      toolsUsed?: string[];
      model?: string;
    } | null = null;
    let streamError: string | null = null;

    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          thread_id: activeThreadId,
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Stream endpoint unavailable");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLines = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;

          try {
            const evt = JSON.parse(dataLines.join("\n")) as {
              type?: string;
              kind?: ThinkingStep["kind"];
              title?: string;
              detail?: string;
              tool?: string;
              text?: string;
              reply?: string;
              latencyMs?: number;
              toolsUsed?: string[];
              model?: string;
              error?: string;
            };

            if (evt.type === "step" && evt.title) {
              const step: ThinkingStep = {
                kind: evt.kind ?? "thinking",
                title: evt.title,
                detail: evt.detail,
                tool: evt.tool,
              };
              capturedSteps.push(step);
              setActiveSteps([...capturedSteps]);
            } else if (evt.type === "reasoning_token" && evt.text) {
              capturedReasoning += evt.text;
              setActiveReasoning(capturedReasoning);
            } else if (evt.type === "token" && evt.text) {
              capturedAnswer += evt.text;
              setActiveAnswer(capturedAnswer);
            } else if (evt.type === "done") {
              finalDone = evt;
            } else if (evt.type === "error") {
              streamError = evt.error || "Agent encountered an error.";
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }

      const replyText =
        finalDone?.reply ??
        (capturedAnswer.trim() || streamError || "Sorry, I could not query the architecture graph right now.");

      setMessages((prev) => [
        ...prev,
        {
          id: `neo-${Date.now()}`,
          role: "assistant",
          content: replyText,
          latencyMs: finalDone?.latencyMs,
          toolsUsed: finalDone?.toolsUsed,
          model: finalDone?.model,
          steps: capturedSteps.length > 0 ? [...capturedSteps] : undefined,
          reasoning: capturedReasoning.trim() || undefined,
        },
      ]);
      void loadSessions();
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `neo-${Date.now()}`,
          role: "assistant",
          content: "Network error while contacting Neo. Please try again.",
        },
      ]);
    } finally {
      setLoading(false);
      setActiveSteps([]);
      setActiveReasoning("");
      setActiveAnswer("");
    }
  };

  const toggleMessageSteps = (id: string) => {
    setExpandedStepsIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-3.5rem)] max-w-[1440px] gap-4 px-4 py-4 sm:px-6">
      {/* Chat History Pane */}
      {showHistory && (
        <aside
          aria-label="Chat History"
          className="flex w-64 shrink-0 flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:w-72"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-3.5 py-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight text-zinc-800">
              <History className="h-3.5 w-3.5 text-zinc-500" />
              Chat History
              <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 tabular-nums">
                {sessions.length}
              </span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void loadSessions()}
                title="Refresh history"
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <MessageSquarePlus className="h-3 w-3" />
                New
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {sessions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 px-3 py-6 text-center text-xs text-zinc-400">
                No saved conversations yet. Ask Neo a question to start.
              </div>
            ) : (
              sessions.map((s) => {
                const isActive = s.threadId === activeThreadId;
                const timeLabel = s.updatedAt
                  ? new Date(s.updatedAt).toLocaleTimeString("en-US", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "";
                return (
                  <div
                    key={s.threadId}
                    onClick={() => void selectSession(s.threadId)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        void selectSession(s.threadId);
                      }
                    }}
                    className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                      isActive
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-700 hover:bg-zinc-100"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{s.title}</p>
                      <p
                        className={`mt-0.5 text-[10px] ${
                          isActive ? "text-zinc-300" : "text-zinc-400"
                        }`}
                      >
                        {s.messageCount} msg{s.messageCount === 1 ? "" : "s"}
                        {timeLabel ? ` · ${timeLabel}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => void deleteSession(s.threadId, e)}
                      aria-label="Delete session"
                      className={`shrink-0 rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 ${
                        isActive ? "hover:bg-zinc-700" : "hover:bg-zinc-200"
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Chat Column */}
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
        {/* Header bar */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 pb-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              title={showHistory ? "Hide chat history" : "Show chat history"}
              className="inline-flex rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
            >
              {showHistory ? (
                <PanelLeftClose className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              )}
            </button>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-900">
                Neo
              </h1>
              <p className="text-[11px] text-zinc-500">
                Enterprise Architecture Graph Assistant
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={startNewChat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900"
          >
            <MessageSquarePlus className="h-3 w-3" />
            New Chat
          </button>
        </div>

        {/* Messages / Empty State */}
        <div className="flex-1 overflow-y-auto py-6">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <Sparkles className="h-5 w-5 text-zinc-700" />
              </div>
              <h2 className="mt-4 text-lg font-semibold tracking-tight text-zinc-900">
                Ask Neo about your architecture graph
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-zinc-500">
                Explore applications, dependencies, technical debt, out-of-support
                technologies, incidents, and IT spend.
              </p>

              <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-xl border border-zinc-200 bg-white p-3 text-left text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${
                    msg.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                      msg.role === "user"
                        ? "bg-zinc-900 text-white"
                        : "border border-zinc-200 bg-white text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                    }`}
                  >
                    {msg.role === "user" ? (
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    ) : (
                      <>
                        {((msg.steps && msg.steps.length > 0) || msg.reasoning) && (
                          <div className="mb-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => toggleMessageSteps(msg.id)}
                              className="flex w-full items-center justify-between gap-2 text-[11px] font-medium text-zinc-600 hover:text-zinc-900"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <Brain className="h-3.5 w-3.5 text-zinc-500" />
                                Thought for{" "}
                                {msg.latencyMs !== undefined
                                  ? `${(msg.latencyMs / 1000).toFixed(1)}s`
                                  : "a moment"}{" "}
                                {msg.steps ? `· ${msg.steps.length} steps` : ""}
                              </span>
                              {expandedStepsIds.has(msg.id) ? (
                                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                              )}
                            </button>
                            {expandedStepsIds.has(msg.id) && (
                              <div className="mt-2.5 space-y-2.5 border-t border-zinc-200/70 pt-2.5">
                                {msg.steps && msg.steps.length > 0 && (
                                  <ThinkingTimeline steps={msg.steps} />
                                )}
                                {msg.reasoning && (
                                  <div className="rounded-lg border border-zinc-200 bg-white p-2.5">
                                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                                      Model Reasoning
                                    </p>
                                    <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-600">
                                      {msg.reasoning}
                                    </pre>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="space-y-1">{renderFormattedText(msg.content)}</div>
                        {(msg.latencyMs !== undefined ||
                          (msg.toolsUsed && msg.toolsUsed.length > 0)) && (
                          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-1.5 text-[10px] text-zinc-400">
                            {msg.model && <span>{msg.model}</span>}
                            {msg.latencyMs !== undefined && (
                              <span>{msg.latencyMs} ms</span>
                            )}
                            {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                              <span className="font-mono">
                                tools: {msg.toolsUsed.join(", ")}
                              </span>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex justify-start">
                  <div className="w-full max-w-[85%] rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    {/* Live Thinking Dropdown */}
                    <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2">
                      <button
                        type="button"
                        onClick={() => setLiveDropdownOpen((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 text-xs font-medium text-zinc-700"
                      >
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2 w-2 animate-ping rounded-full bg-zinc-900" />
                          <span>
                            Neo is thinking... ({(elapsedMs / 1000).toFixed(1)}s ·{" "}
                            {activeSteps.length} step{activeSteps.length === 1 ? "" : "s"})
                          </span>
                        </span>
                        {liveDropdownOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                        )}
                      </button>

                      {liveDropdownOpen && (
                        <div className="mt-2.5 space-y-2.5 border-t border-zinc-200/70 pt-2.5">
                          {activeSteps.length > 0 && (
                            <ThinkingTimeline steps={activeSteps} live />
                          )}
                          {activeReasoning && (
                            <div className="rounded-lg border border-zinc-200 bg-white p-2.5">
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                                Live Model Thinking
                              </p>
                              <pre
                                ref={reasoningBoxRef}
                                className="max-h-40 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-600"
                              >
                                {activeReasoning}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live Streaming Response Text */}
                    {activeAnswer && (
                      <div className="mt-3 space-y-1 text-zinc-700">
                        {renderFormattedText(activeAnswer)}
                      </div>
                    )}
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Bottom Input */}
        <div className="border-t border-zinc-200/80 bg-zinc-50 py-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex items-end gap-2 rounded-xl border border-zinc-200 bg-white p-2 shadow-sm focus-within:border-zinc-400"
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask Neo about APP-ERP-001, tech debt, incidents, or costs..."
              className="max-h-32 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim() || loading}
              aria-label="Send message"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white transition-opacity hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
