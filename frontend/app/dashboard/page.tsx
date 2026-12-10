"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../../lib/api";

interface Doc {
  id: string;
  filename: string;
  version: number;
  status: string;
  page_count: number | null;
  scanned_page_warning: number;
  created_at: string;
}

interface Citation {
  filename: string;
  page: number | null;
  snippet: string;
}

interface Message {
  role: "user" | "assistant";
  text: string;
  citations?: Citation[];
}

export default function Dashboard() {
  const router = useRouter();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.me().catch(() => router.push("/login"));
    refreshDocs();
  }, []);

  async function refreshDocs() {
    try {
      const data = await api.listDocuments();
      setDocs(data.documents);
    } catch {
      router.push("/login");
    }
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      await api.uploadDocument(file);
      await refreshDocs();
    } catch (err: any) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function onDelete(id: string) {
    await api.deleteDocument(id);
    await refreshDocs();
  }

  async function onAsk(e: React.FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    const q = question;
    setMessages((m) => [...m, { role: "user", text: q }]);
    setQuestion("");
    setAsking(true);
    try {
      const data = await api.ask(q);
      setMessages((m) => [...m, { role: "assistant", text: data.answer, citations: data.citations }]);
    } catch (err: any) {
      setMessages((m) => [...m, { role: "assistant", text: `Error: ${err.message}` }]);
    } finally {
      setAsking(false);
    }
  }

  async function onLogout() {
    await api.logout();
    router.push("/login");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Chat With Your Documents</h1>
        <button onClick={onLogout} className="text-sm text-slate-500 underline">
          Log out
        </button>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-medium">Your documents</h2>
        <label className="mb-3 inline-block cursor-pointer rounded-md bg-slate-900 px-3 py-2 text-sm text-white">
          {uploading ? "Uploading..." : "Upload PDF"}
          <input ref={fileInput} type="file" accept="application/pdf" className="hidden" onChange={onUpload} disabled={uploading} />
        </label>
        {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
        <ul className="space-y-2">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center justify-between rounded-md border border-slate-100 p-2 text-sm">
              <div>
                <span className="font-medium">{d.filename}</span>{" "}
                <span className="text-slate-400">
                  v{d.version} · {d.status} · {d.page_count ?? "?"} pages
                  {d.scanned_page_warning > 0 && ` · ${d.scanned_page_warning} page(s) may be scanned images`}
                </span>
              </div>
              <button onClick={() => onDelete(d.id)} className="text-red-600 underline">
                Delete
              </button>
            </li>
          ))}
          {docs.length === 0 && <p className="text-sm text-slate-400">No documents yet.</p>}
        </ul>
      </section>

      <section className="flex flex-1 flex-col rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-medium">Ask a question</h2>
        <div className="mb-3 flex-1 space-y-3 overflow-y-auto">
          {messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "text-right" : "text-left"}>
              <div
                className={
                  "inline-block max-w-xl rounded-md px-3 py-2 text-sm " +
                  (m.role === "user" ? "bg-slate-900 text-white" : "bg-slate-100")
                }
              >
                <p className="whitespace-pre-wrap">{m.text}</p>
                {m.citations && m.citations.length > 0 && (
                  <div className="mt-2 space-y-1 border-t border-slate-300 pt-2 text-xs text-slate-500">
                    {m.citations.map((c, j) => (
                      <div key={j}>
                        <span className="font-medium">
                          {c.filename}, page {c.page ?? "?"}:
                        </span>{" "}
                        "{c.snippet}"
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        <form onSubmit={onAsk} className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask something about your documents..."
            className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button type="submit" disabled={asking} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white">
            {asking ? "Thinking..." : "Ask"}
          </button>
        </form>
      </section>
    </main>
  );
}
