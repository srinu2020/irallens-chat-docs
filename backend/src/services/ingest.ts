import { pool, toVectorLiteral } from "../db";
import { parseUpload } from "./parse";
import { chunkPages } from "./chunk";
import { embedBatch } from "./embeddings";
import { UploadKind } from "./filetype";

/** Wall-clock cap for background ingest (large CSVs + free-tier embed RPM). */
const INGEST_TIMEOUT_MS = Math.max(
  60_000,
  Number(process.env.INGEST_TIMEOUT_MS || 25 * 60_000)
);

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          `Timed out after ${Math.round(ms / 60000)} minutes while ${label}. ` +
            `Large files may exceed Gemini free-tier embed limits — try a smaller file or retry later.`
        )
      );
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

/**
 * Parse → chunk → embed → activate version.
 * Runs after the upload HTTP response so the client isn't blocked.
 */
export async function processDocumentVersion(opts: {
  ownerId: string;
  documentId: string;
  versionId: string;
  buffer: Buffer;
  kind: UploadKind;
}): Promise<void> {
  const { ownerId, versionId } = opts;
  try {
    await withTimeout(runIngest(opts), INGEST_TIMEOUT_MS, "parsing/embedding");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Ingest failed version=${versionId}:`, err);
    await pool.query(
      `UPDATE document_versions
       SET status = 'failed', is_active = false, error_message = $3
       WHERE id = $1 AND owner_id = $2`,
      [versionId, ownerId, message.slice(0, 1000)]
    );
  }
}

async function runIngest(opts: {
  ownerId: string;
  documentId: string;
  versionId: string;
  buffer: Buffer;
  kind: UploadKind;
}): Promise<void> {
  const { ownerId, documentId, versionId, buffer, kind } = opts;

  const parsed = await parseUpload(buffer, kind);
  const chunks = await chunkPages(parsed.pages, kind);
  console.log(
    `Ingest start doc=${documentId} version=${versionId} kind=${kind} pages=${parsed.pageCount} chunks=${chunks.length}`
  );
  if (chunks.length === 0) {
    throw new Error("No extractable text found in this file");
  }

  const embeddings = await embedBatch(chunks.map((c) => c.content));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Multi-row inserts keep Neon round-trips down for large CSVs.
    const INSERT_BATCH = 50;
    for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
      const slice = chunks.slice(i, i + INSERT_BATCH);
      const values: string[] = [];
      const params: unknown[] = [];
      slice.forEach((c, j) => {
        const emb = embeddings[i + j];
        if (!emb || emb.length === 0) {
          throw new Error(
            `Missing embedding for chunk ${i + j} (Gemini rate limit / empty vector). Try again in a minute.`
          );
        }
        const o = params.length;
        values.push(
          `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}::vector)`
        );
        params.push(
          versionId,
          documentId,
          ownerId,
          c.page,
          c.index,
          c.content,
          toVectorLiteral(emb)
        );
      });
      await client.query(
        `INSERT INTO document_chunks
           (version_id, document_id, owner_id, page, chunk_index, content, embedding)
         VALUES ${values.join(",")}`,
        params
      );
    }

    await client.query(
      `UPDATE document_versions SET is_active = false
       WHERE document_id = $1 AND owner_id = $2 AND id <> $3`,
      [documentId, ownerId, versionId]
    );
    await client.query(
      `UPDATE document_versions
       SET status = 'ready', is_active = true, page_count = $1, scanned_page_warning = $2, error_message = NULL
       WHERE id = $3 AND owner_id = $4`,
      [parsed.pageCount, parsed.scannedPageWarning, versionId, ownerId]
    );

    await client.query("COMMIT");
    console.log(
      `Ingest ready doc=${documentId} version=${versionId} pages=${parsed.pageCount} chunks=${chunks.length}`
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
