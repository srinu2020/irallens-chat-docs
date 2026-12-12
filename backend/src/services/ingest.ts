import { pool, toVectorLiteral } from "../db";
import { parseUpload } from "./parse";
import { chunkPages } from "./chunk";
import { embedBatch } from "./embeddings";
import { UploadKind } from "./filetype";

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
  const { ownerId, documentId, versionId, buffer, kind } = opts;
  try {
    const parsed = await parseUpload(buffer, kind);
    const chunks = await chunkPages(parsed.pages);
    const embeddings = await embedBatch(chunks.map((c) => c.content));

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        await client.query(
          `INSERT INTO document_chunks
             (version_id, document_id, owner_id, page, chunk_index, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [versionId, documentId, ownerId, c.page, c.index, c.content, toVectorLiteral(embeddings[i])]
        );
      }

      await client.query(
        `UPDATE document_versions SET is_active = false
         WHERE document_id = $1 AND owner_id = $2 AND id <> $3`,
        [documentId, ownerId, versionId]
      );
      await client.query(
        `UPDATE document_versions
         SET status = 'ready', is_active = true, page_count = $1, scanned_page_warning = $2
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
  } catch (err) {
    console.error(`Ingest failed version=${versionId}:`, err);
    await pool.query(
      `UPDATE document_versions SET status = 'failed', is_active = false WHERE id = $1 AND owner_id = $2`,
      [versionId, ownerId]
    );
  }
}
