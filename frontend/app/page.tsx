import Link from "next/link";

export default function Home() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(31,107,74,0.12),transparent_40%),radial-gradient(circle_at_80%_0%,rgba(28,28,25,0.06),transparent_35%)]" />
      <div className="relative z-10 mx-auto max-w-xl text-center">
        <p className="font-display text-5xl font-semibold tracking-tight text-ink-900 sm:text-6xl">
          DocChat
        </p>
        <p className="mt-4 text-lg text-ink-500">
          Upload your documents. Ask in plain language. Get answers with page citations — or an honest no.
        </p>
        <div className="mt-8 flex items-center justify-center gap-3">
          <Link
            href="/signup"
            className="rounded-2xl bg-ink-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-ink-800"
          >
            Get started
          </Link>
          <Link
            href="/login"
            className="rounded-2xl border border-ink-200 bg-white/70 px-5 py-3 text-sm font-semibold text-ink-700 transition hover:bg-white"
          >
            Log in
          </Link>
        </div>
      </div>
    </main>
  );
}
