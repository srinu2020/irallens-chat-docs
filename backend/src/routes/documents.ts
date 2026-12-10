import { Router } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { v4 as uuid } from "uuid";
import { pool, toVectorLiteral } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { parsePdf } from "../services/parse";
import { chunkPages } from "../services/chunk";
import { embedBatch } from "../services/embeddings";

const router = Router();
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "../../uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({ dest: UPLOAD_DIR, limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

// List current (non-superseded) documents for the logged-in user only.
router.get("/", async (req: AuthedRequest, res) => {
  const result = await pool.query(
    `SELECT id, filename, version, status, page_count, scanned_page_warning, created_at
     FROM documents WHERE owner_id = $1 AND superseded = false ORDER BY created_at DESC`,
    [req.userId]
  );
  res.json({ documents: result.rows });
});

router.post("/upload", upload.single("file"), async (req: AuthedRequest, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "No file uploaded" });
  if (file.mimetype !== "application/pdf" && !file.originalname.toLowerCase().endsWith(".pdf")) {
    fs.unlinkSync(file.path);
    return res.status(400).json({ error: "Only PDF files are supported in this version" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Versioning: same filename + same owner => new version, old one superseded.
    const existing = await client.query(
      `SELECT id, version FROM documents WHERE owner_id = $1 AND filename = $2 AND superseded = false
       ORDER BY version DESC LIMIT 1`,
      [req.userId, file.originalname]
    );
    const nextVersion = existing.rows[0] ? existing.rows[0].version + 1 : 1;
    if (existing.rows[0]) {
      await client.query(`UPDATE documents SET superseded = true WHERE id = $1`, [existing.rows[0].id]);
    }

    const storagePath = path.join(UPLOAD_DIR, `${uuid()}-${file.originalname}`);
    fs.renameSync(file.path, storagePath);

    const docResult = await client.query(
      `INSERT INTO documents (owner_id, filename, storage_path, version, status)
       VALUES ($1, $2, $3, $4, 'processing') RETURNING id`,
      [req.userId, file.originalname, storagePath, nextVersion]
    );
    const documentId = docResult.rows[0].id;
    await client.query("COMMIT");

    // Parse + LangChain chunk + embed. Synchronous for simplicity (documented risk for large PDFs).
    const buffer = fs.readFileSync(storagePath);
    const parsed = await parsePdf(buffer);
    const chunks = await chunkPages(parsed.pages);
    const embeddings = await embedBatch(chunks.map((c) => c.content));

    const insertClient = await pool.connect();
    try {
      await insertClient.query("BEGIN");
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        await insertClient.query(
          `INSERT INTO chunks (document_id, owner_id, page, chunk_index, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [documentId, req.userId, c.page, c.index, c.content, toVectorLiteral(embeddings[i])]
        );
      }
      await insertClient.query(
        `UPDATE documents SET status = 'ready', page_count = $1, scanned_page_warning = $2 WHERE id = $3`,
        [parsed.pageCount, parsed.scannedPageWarning, documentId]
      );
      await insertClient.query("COMMIT");
    } catch (e) {
      await insertClient.query("ROLLBACK");
      await pool.query(`UPDATE documents SET status = 'failed' WHERE id = $1`, [documentId]);
      throw e;
    } finally {
      insertClient.release();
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
    await client.query("ROLLBACK").catch(() => {});
    console.error("Upload failed:", err);
    res.status(500).json({ error: "Upload or processing failed" });
  } finally {
    client.release();
  }
});

// Hard delete: the visible document AND every prior superseded version of the
// same filename for this owner — files, chunk rows, document rows. Nothing soft-deleted.
router.delete("/:id", async (req: AuthedRequest, res) => {
  const client = await pool.connect();
  try {
    const docResult = await client.query(
      `SELECT id, filename, storage_path FROM documents WHERE id = $1 AND owner_id = $2`,
      [req.params.id, req.userId]
    );
    if (docResult.rows.length === 0) return res.status(404).json({ error: "Document not found" });
    const { filename } = docResult.rows[0];

    const allVersions = await client.query(
      `SELECT id, storage_path FROM documents WHERE owner_id = $1 AND filename = $2`,
      [req.userId, filename]
    );
    const ids = allVersions.rows.map((r) => r.id);
    const paths = allVersions.rows.map((r) => r.storage_path);

    await client.query("BEGIN");
    await client.query(`DELETE FROM chunks WHERE owner_id = $1 AND document_id = ANY($2::uuid[])`, [
      req.userId,
      ids,
    ]);
    await client.query(`DELETE FROM documents WHERE owner_id = $1 AND id = ANY($2::uuid[])`, [
      req.userId,
      ids,
    ]);
    await client.query("COMMIT");

    for (const storagePath of paths) {
      if (fs.existsSync(storagePath)) fs.unlinkSync(storagePath);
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
