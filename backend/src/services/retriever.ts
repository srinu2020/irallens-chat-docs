import { BaseRetriever, type BaseRetrieverInput } from "@langchain/core/retrievers";
import { Document } from "@langchain/core/documents";
import { pool, toVectorLiteral } from "../db";
import { embed } from "./embeddings";

export interface RetrievedHit {
  content: string;
  page: number | null;
  filename: string;
  distance: number;
}

export interface OwnerScopedRetrieverInput extends BaseRetrieverInput {
  ownerId: string;
  k?: number;
  maxDistance?: number;
}

/**
 * LangChain retriever that runs pgvector cosine search scoped to one user's
 * current (non-superseded) documents. Privacy + versioning stay in SQL — we
 * do not use a generic LangChain vector store that couldn't enforce owner_id.
 */
export class OwnerScopedPgVectorRetriever extends BaseRetriever {
  lc_namespace = ["chatdocs", "retrievers"];

  private ownerId: string;
  private k: number;
  private maxDistance: number;

  constructor(fields: OwnerScopedRetrieverInput) {
    super(fields);
    this.ownerId = fields.ownerId;
    this.k = fields.k ?? 6;
    this.maxDistance = fields.maxDistance ?? 0.75;
  }

  async _getRelevantDocuments(query: string): Promise<Document[]> {
    const hits = await this.search(query);
    return hits.map(
      (h) =>
        new Document({
          pageContent: h.content,
          metadata: {
            filename: h.filename,
            page: h.page,
            distance: h.distance,
          },
        })
    );
  }

  /** Same retrieval as `_getRelevantDocuments`, returned as plain hits for the API. */
  async search(query: string): Promise<RetrievedHit[]> {
    const queryEmbedding = await embed(query);
    const result = await pool.query(
      `SELECT c.content, c.page, d.filename, (c.embedding <=> $1) AS distance
       FROM chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.owner_id = $2 AND d.superseded = false AND d.status = 'ready'
       ORDER BY c.embedding <=> $1
       LIMIT $3`,
      [toVectorLiteral(queryEmbedding), this.ownerId, this.k]
    );

    return result.rows
      .filter((r) => Number(r.distance) <= this.maxDistance)
      .map((r) => ({
        content: r.content as string,
        page: r.page as number | null,
        filename: r.filename as string,
        distance: Number(r.distance),
      }));
  }
}
