import { Router } from "express";
import { pool } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";

const router = Router();
router.use(requireAuth);

// List this user's conversations (newest first).
router.get("/", async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, created_at, updated_at
       FROM conversations
       WHERE owner_id = $1
       ORDER BY updated_at DESC
       LIMIT 100`,
      [req.userId]
    );
    res.json({ conversations: result.rows });
  } catch (err) {
    console.error("List conversations failed:", err);
    res.status(500).json({ error: "Failed to list conversations" });
  }
});

// Create an empty conversation.
router.post("/", async (req: AuthedRequest, res) => {
  try {
    const title = typeof req.body?.title === "string" && req.body.title.trim()
      ? req.body.title.trim().slice(0, 120)
      : "New chat";
    const result = await pool.query(
      `INSERT INTO conversations (owner_id, title) VALUES ($1, $2)
       RETURNING id, title, created_at, updated_at`,
      [req.userId, title]
    );
    res.status(201).json({ conversation: result.rows[0] });
  } catch (err) {
    console.error("Create conversation failed:", err);
    res.status(500).json({ error: "Failed to create conversation" });
  }
});

// Load one conversation + messages (owner-scoped).
router.get("/:id", async (req: AuthedRequest, res) => {
  try {
    const conv = await pool.query(
      `SELECT id, title, created_at, updated_at
       FROM conversations WHERE id = $1 AND owner_id = $2`,
      [req.params.id, req.userId]
    );
    if (conv.rows.length === 0) return res.status(404).json({ error: "Conversation not found" });

    const messages = await pool.query(
      `SELECT id, role, content, citations, created_at
       FROM messages
       WHERE conversation_id = $1 AND owner_id = $2
       ORDER BY created_at ASC`,
      [req.params.id, req.userId]
    );

    const sources = await pool.query(
      `SELECT ms.message_id, ms.filename, ms.page, ms.snippet
       FROM message_sources ms
       JOIN messages m ON m.id = ms.message_id
       WHERE m.conversation_id = $1 AND ms.owner_id = $2
       ORDER BY ms.created_at ASC`,
      [req.params.id, req.userId]
    );
    const sourcesByMessage = new Map<string, { filename: string; page: number | null; snippet: string }[]>();
    for (const s of sources.rows) {
      const list = sourcesByMessage.get(s.message_id) || [];
      list.push({ filename: s.filename, page: s.page, snippet: s.snippet });
      sourcesByMessage.set(s.message_id, list);
    }

    const feedbackRows = await pool.query(
      `SELECT message_id, feedback FROM answer_logs
       WHERE owner_id = $1 AND conversation_id = $2 AND message_id IS NOT NULL`,
      [req.userId, req.params.id]
    );
    const feedbackByMessage = new Map<string, string>();
    for (const f of feedbackRows.rows) {
      if (f.feedback) feedbackByMessage.set(f.message_id, f.feedback);
    }

    res.json({
      conversation: conv.rows[0],
      messages: messages.rows.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.content,
        citations: sourcesByMessage.get(m.id) || m.citations || undefined,
        feedback: feedbackByMessage.get(m.id) || null,
        created_at: m.created_at,
      })),
    });
  } catch (err) {
    console.error("Get conversation failed:", err);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

// Hard delete conversation + its messages.
router.delete("/:id", async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM conversations WHERE id = $1 AND owner_id = $2 RETURNING id`,
      [req.params.id, req.userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "Conversation not found" });
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete conversation failed:", err);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});

export default router;
