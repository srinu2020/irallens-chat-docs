import { BaseRetriever, type BaseRetrieverInput } from "@langchain/core/retrievers";
import { Document } from "@langchain/core/documents";
import { pool, toVectorLiteral } from "../db";
import { embed } from "./embeddings";
import { ragConfig } from "../config/rag";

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

export function expandQueryForRetrieval(question: string): string {
  const q = question.trim();
  return (
    `${q}\n\n` +
    `Retrieve passages about skills, technologies, tools, experience, education, ` +
    `projects, responsibilities, policies, dates, and other concrete facts in the documents.`
  );
}

export class OwnerScopedPgVectorRetriever extends BaseRetriever {
  lc_namespace = ["chatdocs", "retrievers"];

  private ownerId: string;
  private k: number;
  private maxDistance: number;

  constructor(fields: OwnerScopedRetrieverInput) {
    super(fields);
    this.ownerId = fields.ownerId;
    this.k = fields.k ?? ragConfig.topK;
    this.maxDistance = fields.maxDistance ?? ragConfig.maxDistance;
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

  async search(query: string): Promise<RetrievedHit[]> {
    const queryEmbedding = await embed(expandQueryForRetrieval(query));
    const result = await pool.query(
      `SELECT c.content, c.page, d.filename, (c.embedding <=> $1) AS distance
       FROM document_chunks c
       JOIN document_versions v ON v.id = c.version_id
       JOIN documents d ON d.id = c.document_id
       WHERE c.owner_id = $2
         AND v.is_active = true
         AND v.status = 'ready'
       ORDER BY c.embedding <=> $1
       LIMIT $3`,
      [toVectorLiteral(queryEmbedding), this.ownerId, this.k]
    );

    const ranked = result.rows.map((r) => ({
      content: r.content as string,
      page: r.page as number | null,
      filename: r.filename as string,
      distance: Number(r.distance),
    }));

    if (ranked.length === 0) return [];

    const best = ranked[0].distance;
    const band = best + ragConfig.distanceBand;
    return ranked.filter((r) => r.distance <= this.maxDistance && r.distance <= band);
  }
}
