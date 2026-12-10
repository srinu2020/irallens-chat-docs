import { Router } from "express";
import { pool } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { OwnerScopedPgVectorRetriever } from "../services/retriever";
import { answerFromChunks } from "../services/llm";
import { ragConfig } from "../config/rag";

const router = Router();
router.use(requireAuth);

function titleFromQuestion(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim();
  return cleaned.length <= 60 ? cleaned : `${cleaned.slice(0, 57)}…`;
}

router.post("/", async (req: AuthedRequest, res) => {
  try {
    const { question, conversationId } = req.body || {};
    if (!question || typeof question !== "string") {
      return res.status(400).json({ error: "question is required" });
    }

    let convId: string | null = typeof conversationId === "string" ? conversationId : null;

    if (convId) {
      const owned = await pool.query(
        `SELECT id FROM conversations WHERE id = $1 AND owner_id = $2`,
        [convId, req.userId]
      );
      if (owned.rows.length === 0) {
        return res.status(404).json({ error: "Conversation not found" });
      }
    } else {
      const created = await pool.query(
        `INSERT INTO conversations (owner_id, title) VALUES ($1, $2) RETURNING id`,
        [req.userId, titleFromQuestion(question)]
      );
      convId = created.rows[0].id;
    }

    await pool.query(
      `INSERT INTO messages (conversation_id, owner_id, role, content)
       VALUES ($1, $2, 'user', $3)`,
      [convId, req.userId, question]
    );

    const retriever = new OwnerScopedPgVectorRetriever({
      ownerId: req.userId!,
      k: ragConfig.topK,
      maxDistance: ragConfig.maxDistance,
    });
    const relevant = await retriever.search(question);

    const answer = await answerFromChunks(
      question,
      relevant.map((r) => ({ content: r.content, page: r.page, filename: r.filename }))
    );

    const citations = relevant.map((r) => ({
      filename: r.filename,
      page: r.page,
      snippet: r.content.slice(0, 300),
    }));
    const refused =
      relevant.length === 0 ||
      answer.toLowerCase().includes("couldn't find anything") ||
      answer.toLowerCase().includes("do not contain");

    const assistantMsg = await pool.query(
      `INSERT INTO messages (conversation_id, owner_id, role, content, citations)
       VALUES ($1, $2, 'assistant', $3, $4)
       RETURNING id`,
      [convId, req.userId, answer, JSON.stringify(citations)]
    );
    const messageId = assistantMsg.rows[0].id;

    for (const c of citations) {
      await pool.query(
        `INSERT INTO message_sources (message_id, owner_id, filename, page, snippet)
         VALUES ($1, $2, $3, $4, $5)`,
        [messageId, req.userId, c.filename, c.page, c.snippet]
      );
    }

    // Always log Q / chunks / answer for tuning (and later fine-tune datasets).
    await pool.query(
      `INSERT INTO answer_logs
         (owner_id, conversation_id, message_id, question, answer, retrieved_chunks, distances, refused)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        req.userId,
        convId,
        messageId,
        question,
        answer,
        JSON.stringify(
          relevant.map((r) => ({
            filename: r.filename,
            page: r.page,
            content: r.content.slice(0, 500),
            distance: r.distance,
          }))
        ),
        JSON.stringify(relevant.map((r) => r.distance)),
        refused,
      ]
    );

    await pool.query(
      `UPDATE conversations
       SET updated_at = now(),
           title = CASE
             WHEN title = 'New chat' THEN $3
             ELSE title
           END
       WHERE id = $1 AND owner_id = $2`,
      [convId, req.userId, titleFromQuestion(question)]
    );

    res.json({
      conversationId: convId,
      messageId,
      answer,
      citations,
    });
  } catch (err) {
    console.error("Chat failed:", err);
    res.status(500).json({ error: "Chat failed" });
  }
});

// Thumbs up/down on an assistant message — marks the answer_log for tuning.
router.post("/feedback", async (req: AuthedRequest, res) => {
  try {
    const { messageId, feedback, note } = req.body || {};
    if (!messageId || (feedback !== "up" && feedback !== "down")) {
      return res.status(400).json({ error: "messageId and feedback ('up'|'down') are required" });
    }

    const owned = await pool.query(
      `SELECT id FROM messages WHERE id = $1 AND owner_id = $2 AND role = 'assistant'`,
      [messageId, req.userId]
    );
    if (owned.rows.length === 0) return res.status(404).json({ error: "Message not found" });

    const updated = await pool.query(
      `UPDATE answer_logs
       SET feedback = $1, feedback_note = $2
       WHERE message_id = $3 AND owner_id = $4
       RETURNING id`,
      [feedback, typeof note === "string" ? note.slice(0, 500) : null, messageId, req.userId]
    );

    if (updated.rows.length === 0) {
      // Log row might be missing for older messages — create a stub with feedback only.
      await pool.query(
        `INSERT INTO answer_logs (owner_id, message_id, question, answer, retrieved_chunks, distances, refused, feedback, feedback_note)
         SELECT $1, m.id, '', m.content, '[]'::jsonb, '[]'::jsonb, false, $2, $3
         FROM messages m WHERE m.id = $4 AND m.owner_id = $1`,
        [req.userId, feedback, typeof note === "string" ? note.slice(0, 500) : null, messageId]
      );
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("Feedback failed:", err);
    res.status(500).json({ error: "Failed to save feedback" });
  }
});

export default router;
