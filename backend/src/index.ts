import path from "path";
import dotenv from "dotenv";
// Load .env from the repo root (works whether this runs inside Docker, where
// env vars are injected directly and this is a harmless no-op, or standalone
// via `npm run dev` from backend/, where dotenv/config's default of looking
// only in the current directory would otherwise miss the root .env file).
dotenv.config({ path: path.join(__dirname, "../../.env") });

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import authRouter from "./routes/auth";
import documentsRouter from "./routes/documents";
import chatRouter from "./routes/chat";
import conversationsRouter from "./routes/conversations";
import { requireAuth } from "./middleware/auth";
import { ensureSchema, pool } from "./db";
import { logRagConfig } from "./config/rag";
import { logStorageConfig } from "./services/storage";
import { buildAllowedOrigins, corsOriginDelegate } from "./config/cors";

const app = express();
const PORT = process.env.PORT || 4000;
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection (server stays up):", err);
});

// FRONTEND_URL (+ optional FRONTEND_URLS) and Vercel preview URLs for this project.
const allowedOrigins = buildAllowedOrigins();
app.use(
  cors({
    origin: corsOriginDelegate(allowedOrigins),
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/", (_req, res) => {
  const frontend = process.env.FRONTEND_URL || "http://localhost:3000";
  res.type("html").send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>DocChat API</title>
  <style>
    :root {
      --bg: #0f1419;
      --fg: #e8eef4;
      --muted: #8b9aab;
      --accent: #3d8bfd;
      --card: #1a222c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: "Segoe UI", system-ui, sans-serif;
      color: var(--fg);
      background:
        radial-gradient(ellipse 80% 50% at 50% -20%, #1e3a5f 0%, transparent 55%),
        var(--bg);
      display: grid;
      place-items: center;
      padding: 2rem;
    }
    main {
      width: min(28rem, 100%);
      background: var(--card);
      border: 1px solid #2a3544;
      border-radius: 1.25rem;
      padding: 2rem 1.75rem;
    }
    .brand {
      font-size: 0.75rem;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--accent);
      margin: 0 0 0.75rem;
    }
    h1 {
      margin: 0 0 0.5rem;
      font-size: 1.65rem;
      font-weight: 650;
      letter-spacing: -0.02em;
    }
    p {
      margin: 0 0 1.5rem;
      color: var(--muted);
      line-height: 1.5;
      font-size: 0.95rem;
    }
    .status {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 1.5rem;
      font-size: 0.9rem;
    }
    .dot {
      width: 0.55rem;
      height: 0.55rem;
      border-radius: 50%;
      background: #34d399;
      box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.25);
    }
    .links {
      display: flex;
      flex-wrap: wrap;
      gap: 0.65rem;
    }
    a {
      display: inline-block;
      padding: 0.55rem 0.95rem;
      border-radius: 0.65rem;
      font-size: 0.875rem;
      font-weight: 600;
      text-decoration: none;
      color: var(--fg);
      background: #243041;
      border: 1px solid #334155;
      transition: background 0.15s ease;
    }
    a:hover { background: #2d3d52; }
    a.primary {
      background: var(--accent);
      border-color: transparent;
      color: #fff;
    }
    a.primary:hover { filter: brightness(1.08); }
  </style>
</head>
<body>
  <main>
    <p class="brand">DocChat</p>
    <h1>API is running</h1>
    <p>This is the backend. Chat UI lives on the frontend app.</p>
    <div class="status"><span class="dot" aria-hidden="true"></span> Healthy</div>
    <div class="links">
      <a class="primary" href="/health">Health check</a>
      <a href="${frontend}">Open app</a>
    </div>
  </main>
</body>
</html>`);
});

app.use("/api/auth", authRouter);
// /me needs auth to resolve userId, mounted separately so signup/login stay public
app.get("/api/auth/me", requireAuth, async (req: any, res) => {
  try {
    const result = await pool.query("SELECT id, email FROM users WHERE id = $1", [req.userId]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    res.json({ user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error("GET /api/auth/me failed:", err);
    res.status(500).json({ error: "Failed to load profile" });
  }
});
app.use("/api/documents", documentsRouter);
app.use("/api/conversations", conversationsRouter);
app.use("/api/chat", chatRouter);

ensureSchema()
  .then(() => {
    logRagConfig();
    logStorageConfig();
    app.listen(PORT, () => {
      console.log(`Backend listening on :${PORT} (mock AI: ${process.env.USE_MOCK_AI !== "false"})`);
    });
  })
  .catch((err) => {
    console.error("Failed to ensure schema:", err);
    process.exit(1);
  });