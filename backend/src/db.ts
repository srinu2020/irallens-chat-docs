import fs from "fs";
import path from "path";
import { Pool } from "pg";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Converts a JS number[] embedding into pgvector's text literal format.
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

/** Apply SQL migrations that docker init may have skipped on an existing volume. */
export async function ensureSchema(): Promise<void> {
  // Prefer compiled/copied migrations next to dist/; fall back to src/ in Docker/dev.
  const candidates = [
    path.join(__dirname, "migrations"),
    path.join(process.cwd(), "src/migrations"),
    path.join(__dirname, "../src/migrations"),
  ];
  const dir = candidates.find((p) => fs.existsSync(p));
  if (!dir) throw new Error(`No migrations folder found (tried: ${candidates.join(", ")})`);

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await pool.query(sql);
  }
  console.log(`Schema ensured (${files.length} migration file(s) from ${dir})`);
}
