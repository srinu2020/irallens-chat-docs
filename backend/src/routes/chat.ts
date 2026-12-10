import { Router } from "express";
import { pool, toVectorLiteral } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { embed } from "../services/embeddings";
import { answerFromChunks } from "../services/llm";

const router = Router();
router.use(requireAuth);

const TOP_K = 6;
// Cosine distance threshold below which a chunk is considered relevant enough to use.
// pgvector's <=> operator returns distance (0 = identical), not similarity.
const MAX_DISTANCE = 0.9;

router.post("/", async (req: AuthedRequest, res) => {
  const { question } = req.body || {};
  if (!question || typeof question !== "string") {
    return res.status(400).json({ error: "question is required" });
  }

  const queryEmbedding = await embed(question);

  // Scoped to this user's CURRENT (non-superseded) documents only — both for
  // privacy (owner_id filter) and for version correctness (superseded filter).
  const result = await pool.query(
    `SELECT c.content, c.page, d.filename, (c.embedding <=> $1) AS distance
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.owner_id = $2 AND d.superseded = false AND d.status = 'ready'
     ORDER BY c.embedding <=> $1
     LIMIT $3`,
    [toVectorLiteral(queryEmbedding), req.userId, TOP_K]
  );

  const relevant = result.rows.filter((r) => r.distance <= MAX_DISTANCE);

  const answer = await answerFromChunks(
    question,
    relevant.map((r) => ({ content: r.content, page: r.page, filename: r.filename }))
  );

  res.json({
    answer,
    citations: relevant.map((r) => ({
      filename: r.filename,
      page: r.page,
      snippet: r.content.slice(0, 300),
    })),
  });
});

export default router;
