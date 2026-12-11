/**
 * Allowed browser origins for credentialed CORS.
 * - FRONTEND_URL (canonical, e.g. production Vercel)
 * - FRONTEND_URLS (comma-separated extras)
 * - localhost for local UI
 * - any https://irallens-chat-docs*.vercel.app preview URL
 */
export function buildAllowedOrigins(): Set<string> {
  const set = new Set<string>();
  set.add("http://localhost:3000");
  const primary = process.env.FRONTEND_URL?.trim();
  if (primary) set.add(primary.replace(/\/$/, ""));
  for (const part of (process.env.FRONTEND_URLS || "").split(",")) {
    const o = part.trim().replace(/\/$/, "");
    if (o) set.add(o);
  }
  return set;
}

const vercelPreview =
  /^https:\/\/irallens-chat-docs[\w-]*\.vercel\.app$/i;

export function isOriginAllowed(origin: string | undefined, allowed: Set<string>): boolean {
  if (!origin) return true; // same-origin / curl / server-to-server
  if (allowed.has(origin)) return true;
  if (vercelPreview.test(origin)) return true;
  return false;
}

export function corsOriginDelegate(allowed: Set<string>) {
  return function originCheck(
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) {
    if (isOriginAllowed(origin, allowed)) {
      callback(null, true);
      return;
    }
    callback(new Error(`CORS blocked for origin: ${origin}`));
  };
}
