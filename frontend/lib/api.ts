const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  return data;
}

export const api = {
  signup: (email: string, password: string) =>
    request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email, password }) }),
  login: (email: string, password: string) =>
    request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  deleteAccount: () => request("/api/auth/account", { method: "DELETE" }),
  me: () => request("/api/auth/me"),
  listDocuments: () => request("/api/documents"),
  getDocument: (id: string) => request(`/api/documents/${id}`),
  getSuggestions: () => request("/api/documents/suggestions"),
  deleteDocument: (id: string) => request(`/api/documents/${id}`, { method: "DELETE" }),
  async uploadDocument(file: File) {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/documents/upload`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    // 202 = accepted, processing in background
    if (!res.ok && res.status !== 202) throw new Error(data.error || "Upload failed");
    return data;
  },
  /** Poll until status is ready or failed (or client wait timeout). */
  async waitForDocument(id: string, opts?: { timeoutMs?: number; intervalMs?: number }) {
    const timeoutMs = opts?.timeoutMs ?? 5 * 60_000;
    const intervalMs = opts?.intervalMs ?? 1500;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const data = await request(`/api/documents/${id}`);
      const doc = data.document;
      const status = doc?.status as string;
      if (status === "ready") return doc;
      if (status === "failed") {
        const reason = (doc?.error_message as string | undefined)?.trim();
        throw new Error(reason || "Document processing failed");
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(
      "Timed out waiting for processing. The server may still be embedding in the background — check status under Your files, or retry in a few minutes."
    );
  },
  listConversations: () => request("/api/conversations"),
  getConversation: (id: string) => request(`/api/conversations/${id}`),
  deleteConversation: (id: string) => request(`/api/conversations/${id}`, { method: "DELETE" }),
  ask: (question: string, conversationId?: string | null) =>
    request("/api/chat", {
      method: "POST",
      body: JSON.stringify({ question, conversationId: conversationId || undefined }),
    }),
  feedback: (messageId: string, feedback: "up" | "down", note?: string) =>
    request("/api/chat/feedback", {
      method: "POST",
      body: JSON.stringify({ messageId, feedback, note }),
    }),
};
