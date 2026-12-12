"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, api } from "../../lib/api";
import { MarkdownMessage } from "./MarkdownMessage";
import { SourceList } from "./SourceList";
import { useColdStartHint, useToast } from "./Toast";

interface Doc {
  id: string;
  filename: string;
  version: number;
  status: string;
  page_count: number | null;
  scanned_page_warning: number;
  error_message?: string | null;
  created_at: string;
}

interface Citation {
  filename: string;
  page: number | null;
  snippet: string;
}

interface Message {
  id?: string;
  role: "user" | "assistant";
  text: string;
  citations?: Citation[];
  feedback?: "up" | "down" | null;
}

interface Conversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export function ChatApp({ conversationId }: { conversationId?: string }) {
  const router = useRouter();
  const toast = useToast();
  useColdStartHint();
  const routeId = conversationId || null;

  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [loadingChat, setLoadingChat] = useState(Boolean(routeId));
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [docsOpen, setDocsOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  // Chips only after an upload in this New chat session — not just because
  // older files already exist under "Your files".
  const [showSuggestionChips, setShowSuggestionChips] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api
      .me()
      .then((data) => {
        const email = data?.user?.email as string | undefined;
        if (email) setUserEmail(email);
        refreshDocs();
        refreshConversations();
      })
      .catch((err) => {
        // Only bounce on real auth failures — not on transient API/network errors.
        if (err instanceof ApiError && err.status === 401) {
          toast.warning("Session expired", "Please log in again.");
          router.push("/login");
          return;
        }
        toast.error(
          "Could not reach the API",
          err instanceof Error ? err.message : "Try refreshing — the server may be waking up."
        );
        refreshDocs();
        refreshConversations();
      });
  }, []);

  // Opening New chat (/dashboard) always resets to the upload prompt.
  useEffect(() => {
    if (!routeId) {
      setShowSuggestionChips(false);
      setSuggestions([]);
      setLoadingSuggestions(false);
    }
  }, [routeId]);

  async function loadSuggestions() {
    setLoadingSuggestions(true);
    try {
      const data = await api.getSuggestions();
      setSuggestions(data.suggestions || []);
      setShowSuggestionChips(true);
    } catch {
      setSuggestions([]);
      setShowSuggestionChips(false);
    } finally {
      setLoadingSuggestions(false);
    }
  }

  // Load chat from URL — survives reload like ChatGPT /c/:id
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!routeId) {
        setMessages([]);
        setQuestion("");
        setLoadingChat(false);
        return;
      }
      setLoadingChat(true);
      try {
        const data = await api.getConversation(routeId);
        if (cancelled) return;
        setMessages(data.messages);
        setQuestion("");
      } catch {
        if (cancelled) return;
        router.replace("/dashboard");
      } finally {
        if (!cancelled) setLoadingChat(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [routeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  async function refreshDocs() {
    try {
      const data = await api.listDocuments();
      setDocs(data.documents);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        toast.warning("Session expired", "Please log in again.");
        router.push("/login");
      }
      // Non-auth failures: leave the user on the dashboard (cold start / network).
    }
  }

  async function refreshConversations() {
    try {
      const data = await api.listConversations();
      setConversations(data.conversations);
    } catch {
      // auth redirect handled elsewhere
    }
  }

  function openConversation(id: string) {
    router.push(`/dashboard/c/${id}`);
  }

  function pickFile() {
    fileInput.current?.click();
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      toast.info(
        "Uploading…",
        file.name.toLowerCase().endsWith(".csv")
          ? "Large CSVs can take several minutes to embed (Gemini rate limits)."
          : file.name
      );
      // Fast accept (202): file stored, parse/embed continue in background.
      const data = await api.uploadDocument(file);
      await refreshDocs();
      setDocsOpen(true);
      const docId = data.document?.id as string | undefined;
      toast.info(
        "Processing in background",
        "Parsing, OCR (if needed), and embeddings — this can take a minute."
      );
      if (docId) {
        // Large CSVs need longer wait (Gemini free-tier embed RPM).
        const waitMs = file.name.toLowerCase().endsWith(".csv") ? 20 * 60_000 : 5 * 60_000;
        try {
          await api.waitForDocument(docId, { timeoutMs: waitMs });
        } catch (waitErr: any) {
          await refreshDocs();
          const waitMsg = String(waitErr?.message || "");
          if (/timed out/i.test(waitMsg)) {
            // File is stored; embeds may still finish in the background.
            toast.warning(
              "Still processing",
              "Embeddings are taking longer than expected (Gemini rate limits). Watch status under Your files — refresh in a few minutes."
            );
            return;
          }
          throw waitErr;
        }
        await refreshDocs();
      }
      toast.success("Document ready", "You can ask questions about this file now.");
      await loadSuggestions();
    } catch (err: any) {
      setUploadError(err.message);
      toast.error("Upload failed", err.message);
      await refreshDocs();
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function onDeleteDoc(id: string) {
    try {
      await api.deleteDocument(id);
      toast.success("Document deleted");
      await refreshDocs();
    } catch (err: any) {
      toast.error("Could not delete document", err.message);
    }
  }

  async function onDeleteConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await api.deleteConversation(id);
      toast.success("Chat deleted");
      await refreshConversations();
      if (routeId === id) router.push("/dashboard");
    } catch (err: any) {
      toast.error("Could not delete chat", err.message);
    }
  }

  async function onAsk(e?: FormEvent) {
    e?.preventDefault();
    if (!question.trim() || asking) return;
    const q = question.trim();
    setMessages((m) => [...m, { role: "user", text: q }]);
    setQuestion("");
    setAsking(true);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    try {
      const data = await api.ask(q, routeId);
      setMessages((m) => [
        ...m,
        {
          id: data.messageId,
          role: "assistant",
          text: data.answer,
          citations: data.citations,
          feedback: null,
        },
      ]);
      await refreshConversations();
      if (data.conversationId && data.conversationId !== routeId) {
        router.replace(`/dashboard/c/${data.conversationId}`);
      }
      if (!data.citations?.length) {
        toast.warning("No sources found", "The answer may be a refusal — nothing relevant was retrieved.");
      }
    } catch (err: any) {
      setMessages((m) => [...m, { role: "assistant", text: `Error: ${err.message}` }]);
      toast.error("Chat failed", err.message + " — if this is the first request, the API may still be waking up.");
    } finally {
      setAsking(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void onAsk();
    }
  }

  function autoGrow(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }

  async function onLogout() {
    try {
      await api.logout();
      toast.info("Logged out");
    } catch {
      /* still leave */
    }
    router.push("/login");
  }

  async function onFeedback(messageId: string | undefined, feedback: "up" | "down") {
    if (!messageId) return;
    setMessages((msgs) =>
      msgs.map((m) => (m.id === messageId ? { ...m, feedback } : m))
    );
    try {
      await api.feedback(messageId, feedback);
      toast.success(
        feedback === "up" ? "Thanks for the feedback" : "Logged for tuning",
        feedback === "down" ? "We’ll use this to improve retrieval later." : undefined
      );
    } catch {
      toast.warning("Could not save feedback");
    }
  }

  async function onDeleteAccount() {
    const ok = window.confirm(
      "Delete your account permanently? This removes all documents, chats, and files. This cannot be undone."
    );
    if (!ok) return;
    try {
      await api.deleteAccount();
      toast.success("Account deleted");
      router.push("/signup");
    } catch (err: any) {
      toast.error("Could not delete account", err.message);
    }
  }

  function newChat() {
    setShowSuggestionChips(false);
    setSuggestions([]);
    setMessages([]);
    setQuestion("");
    router.push("/dashboard");
    textareaRef.current?.focus();
  }

  const activeTitle =
    conversations.find((c) => c.id === routeId)?.title ||
    (messages.length ? "Chat" : "New chat");

  return (
    <div className="flex h-screen overflow-hidden text-ink-900">
      <input
        ref={fileInput}
        type="file"
        accept=".pdf,.csv,.docx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={onUpload}
        disabled={uploading}
      />

      <aside
        className={`${
          sidebarOpen ? "w-[280px]" : "w-0"
        } shrink-0 overflow-hidden border-r border-ink-200/80 bg-ink-100/90 backdrop-blur transition-[width] duration-200`}
      >
        <div className="flex h-full w-[280px] flex-col">
          <div className="px-3 pb-2 pt-3">
            <button
              onClick={newChat}
              className="flex w-full items-center gap-2 rounded-xl border border-ink-200 bg-white px-3 py-2.5 text-sm font-medium text-ink-800 transition hover:bg-ink-50"
            >
              <span className="text-lg leading-none">+</span>
              New chat
            </button>
          </div>

          <div className="chat-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            <div className="px-1 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-ink-400">
              Chats
            </div>
            {conversations.length === 0 && (
              <p className="px-2 py-2 text-sm text-ink-400">Your conversations will show up here.</p>
            )}
            <div className="space-y-0.5">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openConversation(c.id)}
                  className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition ${
                    routeId === c.id ? "bg-white shadow-sm" : "hover:bg-white/80"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-800" title={c.title}>
                    {c.title}
                  </span>
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => onDeleteConversation(c.id, e)}
                    className="shrink-0 text-xs text-ink-400 opacity-0 transition hover:text-red-600 group-hover:opacity-100"
                    title="Delete chat"
                  >
                    ×
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-ink-200/80">
            <button
              type="button"
              onClick={() => setDocsOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-ink-600 hover:bg-white/50"
            >
              <span>Your files{docs.length > 0 ? ` (${docs.length})` : ""}</span>
              <span className="text-ink-400">{docsOpen ? "▾" : "▸"}</span>
            </button>
            {docsOpen && (
              <div className="max-h-48 space-y-1 overflow-y-auto px-3 pb-3">
                {docs.length === 0 && (
                  <p className="px-1 text-xs text-ink-400">No files yet. Use the paperclip below to attach one.</p>
                )}
                {docs.map((d) => (
                  <div key={d.id} className="group flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-white/80">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink-800" title={d.filename}>
                        {d.filename}
                      </p>
                      <p className="text-ink-400">
                        v{d.version} · {d.status}
                        {d.scanned_page_warning > 0 ? " · may be scanned" : ""}
                      </p>
                      {d.status === "failed" && d.error_message && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-red-600/90" title={d.error_message}>
                          {d.error_message}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => onDeleteDoc(d.id)}
                      className="text-ink-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              onClick={onLogout}
              className="w-full border-t border-ink-200/60 px-4 py-2.5 text-left text-sm text-ink-500 transition hover:bg-white hover:text-ink-800"
            >
              Log out
            </button>
            <button
              onClick={onDeleteAccount}
              className="w-full px-4 py-2.5 text-left text-sm text-red-600/80 transition hover:bg-white hover:text-red-700"
            >
              Delete account
            </button>
          </div>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-14 shrink-0 items-center gap-3 border-b border-ink-200/60 px-4 py-2">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="rounded-lg px-2 py-1.5 text-sm text-ink-500 transition hover:bg-ink-100 hover:text-ink-800"
            aria-label="Toggle sidebar"
          >
            ☰
          </button>
          <h1 className="min-w-0 flex-1 truncate font-display text-lg font-semibold tracking-tight text-ink-900">
            {activeTitle}
          </h1>
          {userEmail && (
            <div className="flex max-w-[40%] shrink-0 flex-col items-center gap-0.5 pl-2 text-center">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-white"
                aria-hidden
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </span>
              <span className="max-w-full truncate text-[10px] leading-tight text-ink-500" title={userEmail}>
                {userEmail}
              </span>
            </div>
          )}
        </header>

        <div className="chat-scroll flex-1 overflow-y-auto">
          {loadingChat ? (
            <div className="flex h-full items-center justify-center text-sm text-ink-400">Loading chat…</div>
          ) : messages.length === 0 && !asking ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 text-center">
              {!showSuggestionChips ? (
                <>
                  <p className="font-display text-3xl font-semibold tracking-tight text-ink-900 animate-fade-up">
                    Upload a file to get started
                  </p>
                  <p className="mt-3 max-w-md text-ink-500 animate-fade-up" style={{ animationDelay: "40ms" }}>
                    PDF, CSV, or Word (.docx). Suggested questions appear after the file is ready.
                  </p>
                  <button
                    type="button"
                    onClick={pickFile}
                    disabled={uploading}
                    className="mt-8 rounded-2xl bg-ink-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-ink-800 animate-fade-up"
                    style={{ animationDelay: "80ms" }}
                  >
                    {uploading || loadingSuggestions ? "Processing…" : "Upload file"}
                  </button>
                  <p className="mt-4 text-xs text-ink-400 animate-fade-up" style={{ animationDelay: "100ms" }}>
                    Or use the paperclip under the message box
                  </p>
                </>
              ) : (
                <>
                  <p className="font-display text-3xl font-semibold tracking-tight text-ink-900 animate-fade-up">
                    What do you want to know?
                  </p>
                  <p className="mt-3 max-w-md text-ink-500 animate-fade-up" style={{ animationDelay: "40ms" }}>
                    Suggestions below are based on the file you just uploaded. Or type your own question.
                  </p>
                  {suggestions.length > 0 ? (
                    <div
                      className="mt-8 grid w-full gap-2 sm:grid-cols-2 animate-fade-up"
                      style={{ animationDelay: "80ms" }}
                    >
                      {suggestions.map((hint) => (
                        <button
                          key={hint}
                          type="button"
                          onClick={() => {
                            setQuestion(hint);
                            textareaRef.current?.focus();
                          }}
                          className="rounded-2xl border border-ink-200 bg-white/70 px-4 py-3 text-left text-sm text-ink-600 transition hover:border-ink-300 hover:bg-white"
                        >
                          {hint}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-8 text-sm text-ink-400 animate-fade-up" style={{ animationDelay: "80ms" }}>
                      Preparing suggestions from your file…
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
              {messages.map((m, i) => (
                <div key={m.id || i} className={`animate-fade-up ${m.role === "user" ? "flex justify-end" : ""}`}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] rounded-3xl bg-ink-900 px-4 py-3 text-[15px] leading-relaxed text-white">
                      <p className="whitespace-pre-wrap">{m.text}</p>
                    </div>
                  ) : (
                    <div className="max-w-full">
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent">
                        DocChat
                      </div>
                      <div>
                        <MarkdownMessage content={m.text} />
                        {m.citations && m.citations.length > 0 && (
                          <SourceList citations={m.citations} />
                        )}
                        {m.id && (
                          <div className="mt-3 flex items-center gap-1">
                            <button
                              type="button"
                              title="Helpful"
                              onClick={() => void onFeedback(m.id, "up")}
                              className={`rounded-lg px-2 py-1 text-xs transition ${
                                m.feedback === "up"
                                  ? "bg-ink-900 text-white"
                                  : "text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                              }`}
                              aria-label="Thumbs up"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              title="Not helpful"
                              onClick={() => void onFeedback(m.id, "down")}
                              className={`rounded-lg px-2 py-1 text-xs transition ${
                                m.feedback === "down"
                                  ? "bg-ink-900 text-white"
                                  : "text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                              }`}
                              aria-label="Thumbs down"
                            >
                              ▼
                            </button>
                            <span className="ml-1 text-[11px] text-ink-400">
                              {m.feedback === "down"
                                ? "Thanks — logged for tuning"
                                : m.feedback === "up"
                                  ? "Thanks"
                                  : "Was this helpful?"}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {asking && (
                <div className="animate-fade-up">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent">
                    DocChat
                  </div>
                  <p className="text-sm text-ink-400">Thinking…</p>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        <div className="shrink-0 px-4 pb-5 pt-2">
          <div className="mx-auto max-w-2xl">
            {uploadError && <p className="mb-2 px-1 text-xs text-red-600">{uploadError}</p>}
            {uploading && (
              <p className="mb-2 px-1 text-xs text-ink-500">
                Uploading… then parsing & embedding in the background (you can watch status under Your files).
              </p>
            )}

            <form onSubmit={onAsk}>
              <div className="shadow-composer flex items-end gap-1 rounded-3xl border border-ink-200 bg-white px-2 py-2">
                <button
                  type="button"
                  onClick={pickFile}
                  disabled={uploading}
                  title="Attach PDF, CSV, or Word (.docx)"
                  className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-ink-500 transition hover:bg-ink-100 hover:text-ink-800 disabled:opacity-40"
                  aria-label="Attach PDF, CSV, or Word document"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={question}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                    autoGrow(e.target);
                  }}
                  onKeyDown={onKeyDown}
                  placeholder="Message DocChat…"
                  className="max-h-[180px] flex-1 resize-none bg-transparent px-1 py-2.5 text-[15px] leading-6 text-ink-900 outline-none placeholder:text-ink-400"
                />
                <button
                  type="submit"
                  disabled={asking || !question.trim()}
                  className="mb-0.5 rounded-2xl bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-ink-200 disabled:text-ink-400"
                >
                  Send
                </button>
              </div>
            </form>
            <p className="mt-2 text-center text-[11px] text-ink-400">
              Paperclip = PDF / CSV / DOCX · Files live under “Your files” · Enter to send
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
