"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "../../lib/api";

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const router = useRouter();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.signup(email, password);
      router.push("/dashboard");
    } catch (err: any) {
      setError(err.message);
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
          className="w-full rounded-2xl bg-ink-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-ink-800"
        >
          Sign up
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
