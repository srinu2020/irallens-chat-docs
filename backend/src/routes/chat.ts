import { Router } from "express";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { OwnerScopedPgVectorRetriever } from "../services/retriever";
import { answerFromChunks } from "../services/llm";

const router = Router();
router.use(requireAuth);

// Cosine distance threshold (pgvector <=>). Real Gemini embeddings are tighter
// than the bag-of-words mock (relevant ~0.34 vs off-topic ~0.55+).
const MAX_DISTANCE = process.env.USE_MOCK_AI === "false" ? 0.45 : 0.75;
const TOP_K = 6;

router.post("/", async (req: AuthedRequest, res) => {
  try {
    const { question } = req.body || {};
    if (!question || typeof question !== "string") {
      return res.status(400).json({ error: "question is required" });
    }

    // LangChain retriever: embed + owner-scoped pgvector search.
    const retriever = new OwnerScopedPgVectorRetriever({
      ownerId: req.userId!,
      k: TOP_K,
      maxDistance: MAX_DISTANCE,
    });
    const relevant = await retriever.search(question);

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
  } catch (err) {
    console.error("Chat failed:", err);
    res.status(500).json({ error: "Chat failed" });
  }
});

export default router;
