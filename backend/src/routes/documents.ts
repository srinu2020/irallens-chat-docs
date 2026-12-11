import { Router } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { pool, toVectorLiteral } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { parsePdf } from "../services/parse";
import { chunkPages } from "../services/chunk";
import { embedBatch } from "../services/embeddings";
import { suggestQuestionsForUser } from "../services/suggestions";
import { deleteStored, savePdf } from "../services/storage";

const router = Router();

// Temp disk for multer; final storage is S3 (if configured) or permanent local uploads/.
const TMP_DIR = process.env.UPLOAD_TMP_DIR || path.join(__dirname, "../../uploads/tmp");
fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({ dest: TMP_DIR, limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

function unlinkQuiet(p?: string) {
  if (p && fs.existsSync(p)) fs.unlinkSync(p);
}

// List active (is_active) versions for this user only.
router.get("/", async (req: AuthedRequest, res) => {
  const result = await pool.query(
    `SELECT d.id, d.filename, v.version, v.status, v.page_count, v.scanned_page_warning, v.created_at
     FROM documents d
     JOIN document_versions v ON v.document_id = d.id AND v.is_active = true
     WHERE d.owner_id = $1
     ORDER BY v.created_at DESC`,
    [req.userId]
  );
  res.json({ documents: result.rows });
});

router.get("/suggestions", async (req: AuthedRequest, res) => {
  try {
    const suggestions = await suggestQuestionsForUser(req.userId!);
    res.json({ suggestions });
  } catch (err) {
    console.error("Suggestions failed:", err);
    res.status(500).json({ error: "Failed to load suggestions" });
  }
});

router.post("/upload", upload.single("file"), async (req: AuthedRequest, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "No file uploaded" });
  if (file.mimetype !== "application/pdf" && !file.originalname.toLowerCase().endsWith(".pdf")) {
    unlinkQuiet(file.path);
    return res.status(400).json({ error: "Only PDF files are supported in this version" });
  }

  let versionId: string | null = null;
  let documentId: string | null = null;
  let nextVersion = 1;
  let storagePath: string | null = null;

  try {
    const buffer = fs.readFileSync(file.path);

    // Logical document upsert (owner-scoped). Do NOT deactivate the old version yet.
    const existingDoc = await pool.query(
      `SELECT id FROM documents WHERE owner_id = $1 AND filename = $2`,
      [req.userId, file.originalname]
    );

    if (existingDoc.rows[0]) {
      documentId = existingDoc.rows[0].id;
      const ver = await pool.query(
        `SELECT COALESCE(MAX(version), 0) AS max_version FROM document_versions WHERE document_id = $1`,
        [documentId]
      );
      nextVersion = Number(ver.rows[0].max_version) + 1;
    } else {
      const created = await pool.query(
        `INSERT INTO documents (owner_id, filename) VALUES ($1, $2) RETURNING id`,
        [req.userId, file.originalname]
      );
      documentId = created.rows[0].id;
      nextVersion = 1;
    }

    storagePath = await savePdf(req.userId!, file.originalname, buffer);
    unlinkQuiet(file.path);

    // New version starts inactive — old active version keeps serving retrieval until success.
    const versionInsert = await pool.query(
      `INSERT INTO document_versions
         (document_id, owner_id, version, storage_path, status, is_active)
       VALUES ($1, $2, $3, $4, 'processing', false)
       RETURNING id`,
      [documentId, req.userId, nextVersion, storagePath]
    );
    versionId = versionInsert.rows[0].id;

    const parsed = await parsePdf(buffer);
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
          [versionId, documentId, req.userId, c.page, c.index, c.content, toVectorLiteral(embeddings[i])]
        );
      }

      // Activate only after successful processing.
      await client.query(
        `UPDATE document_versions SET is_active = false
         WHERE document_id = $1 AND owner_id = $2 AND id <> $3`,
        [documentId, req.userId, versionId]
      );
      await client.query(
        `UPDATE document_versions
         SET status = 'ready', is_active = true, page_count = $1, scanned_page_warning = $2
         WHERE id = $3 AND owner_id = $4`,
        [parsed.pageCount, parsed.scannedPageWarning, versionId, req.userId]
      );

      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      await pool.query(
        `UPDATE document_versions SET status = 'failed', is_active = false WHERE id = $1`,
        [versionId]
      );
      throw e;
    } finally {
      client.release();
    }

    res.json({
      document: {
        id: documentId,
        filename: file.originalname,
        version: nextVersion,
        pageCount: parsed.pageCount,
        chunkCount: chunks.length,
        scannedPageWarning: parsed.scannedPageWarning,
      },
    });
  } catch (err) {
    console.error("Upload failed:", err);
    unlinkQuiet(file?.path);
    if (storagePath) await deleteStored(storagePath).catch(() => {});
    res.status(500).json({ error: "Upload or processing failed" });
  }
});

// Hard delete logical document + every version + chunks + files.
router.delete("/:id", async (req: AuthedRequest, res) => {
  const client = await pool.connect();
  try {
    const docResult = await client.query(
      `SELECT id, filename FROM documents WHERE id = $1 AND owner_id = $2`,
      [req.params.id, req.userId]
    );
    if (docResult.rows.length === 0) return res.status(404).json({ error: "Document not found" });

    const versions = await client.query(
      `SELECT id, storage_path FROM document_versions WHERE document_id = $1 AND owner_id = $2`,
      [req.params.id, req.userId]
    );
    const paths = versions.rows.map((r) => r.storage_path as string);

    await client.query("BEGIN");
    // Cascades: document_chunks via version/document FKs, versions via document FK.
    await client.query(`DELETE FROM documents WHERE id = $1 AND owner_id = $2`, [
      req.params.id,
      req.userId,
    ]);
    await client.query("COMMIT");

    for (const storagePath of paths) {
      await deleteStored(storagePath);
    }
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Delete failed:", err);
    res.status(500).json({ error: "Delete failed" });
  } finally {
    client.release();
  }
});

export default router;
