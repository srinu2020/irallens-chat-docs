"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "../../lib/api";
import { useToast } from "../components/Toast";

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    toast.info("Creating account…", "If this hangs, the API may be waking up (30–60s).");
    try {
      await api.signup(email, password);
      toast.success("Account created", "You’re signed in — upload a PDF, CSV, or Word file to start.");
      // Full navigation so the auth cookie is reliably available on the next page.
      window.location.assign("/dashboard");
    } catch (err: any) {
      setError(err.message);
      toast.error("Signup failed", err.message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-sm space-y-4 rounded-3xl border border-ink-200 bg-white/80 p-8 shadow-composer backdrop-blur"
      >
        <div>
          <p className="font-display text-2xl font-semibold text-ink-900">DocChat</p>
          <h1 className="mt-1 text-sm text-ink-500">Create your account</h1>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <input
          type="email"
          required
          placeholder="Email"
          className="w-full rounded-2xl border border-ink-200 bg-ink-50/50 px-4 py-3 text-sm outline-none ring-accent focus:ring-2"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          type="password"
          required
          placeholder="Password (min 8 characters)"
          className="w-full rounded-2xl border border-ink-200 bg-ink-50/50 px-4 py-3 text-sm outline-none ring-accent focus:ring-2"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-2xl bg-ink-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-ink-800 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Sign up"}
        </button>
        <p className="text-center text-sm text-ink-500">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-accent hover:underline">
            Log in
          </Link>
        </p>
      </form>
    </main>
  );
}
