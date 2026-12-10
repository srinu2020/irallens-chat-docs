import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-3xl font-semibold">Chat With Your Documents</h1>
      <p className="max-w-md text-slate-600">
        Upload your documents, ask questions in plain language, and get answers with citations
        back to the exact page they came from.
      </p>
      <div className="flex gap-3">
        <Link href="/signup" className="rounded-md bg-slate-900 px-4 py-2 text-white">
          Sign up
        </Link>
        <Link href="/login" className="rounded-md border border-slate-300 px-4 py-2">
          Log in
        </Link>
      </div>
    </main>
  );
}
