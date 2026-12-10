import { Pool } from "pg";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Converts a JS number[] embedding into pgvector's text literal format.
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}
