import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import authRouter from "./routes/auth";
import documentsRouter from "./routes/documents";
import chatRouter from "./routes/chat";
import { requireAuth } from "./middleware/auth";

const app = express();
const PORT = process.env.PORT || 4000;

app.use(
  cors({
    origin: process.env.NEXT_PUBLIC_API_URL ? true : "http://localhost:3000",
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
app.use("/api/chat", chatRouter);

app.listen(PORT, () => {
  console.log(`Backend listening on :${PORT} (mock AI: ${process.env.USE_MOCK_AI !== "false"})`);
});
