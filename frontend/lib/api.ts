const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

async function request(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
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
    if (!res.ok) throw new Error(data.error || "Upload failed");
    return data;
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
