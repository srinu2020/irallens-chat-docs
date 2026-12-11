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
import { ensureSchema } from "./db";
import { logRagConfig } from "./config/rag";
import { logStorageConfig } from "./services/storage";

const app = express();
const PORT = process.env.PORT || 4000;
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection (server stays up):", err);
});

// FRONTEND_URL lets you point this at a deployed frontend; defaults to the
// local Next.js dev server.
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use("/api/auth", authRouter);
// /me needs auth to resolve userId, mounted separately so signup/login stay public
app.get("/api/auth/me", requireAuth, (req: any, res) => res.json({ userId: req.userId }));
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