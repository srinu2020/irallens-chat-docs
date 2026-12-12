import { Router } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { pool } from "../db";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { suggestQuestionsForUser } from "../services/suggestions";
import { deleteStored, saveUpload } from "../services/storage";
import { processDocumentVersion } from "../services/ingest";
import {
  ALLOWED_UPLOAD_HINT,
  contentTypeFor,
  detectUploadKind,
  extensionOf,
} from "../services/filetype";

const router = Router();

// Temp disk for multer; final storage is S3 (if configured) or permanent local uploads/.
const TMP_DIR = process.env.UPLOAD_TMP_DIR || path.join(__dirname, "../../uploads/tmp");
fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({ dest: TMP_DIR, limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

function unlinkQuiet(p?: string) {
  if (p && fs.existsSync(p)) fs.unlinkSync(p);
}

// Latest version per document (includes processing/failed — not only is_active).
router.get("/", async (req: AuthedRequest, res) => {
  const result = await pool.query(
    `SELECT DISTINCT ON (d.id)
       d.id, d.filename, v.id AS version_id, v.version, v.status,
       v.page_count, v.scanned_page_warning, v.error_message, v.created_at
     FROM documents d
     JOIN document_versions v ON v.document_id = d.id
     WHERE d.owner_id = $1
     ORDER BY d.id, v.version DESC`,
    [req.userId]
  );
  // Sort by newest activity for the UI.
  const documents = result.rows.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  res.json({ documents });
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

// Single document + latest version status (for polling while processing).
router.get("/:id", async (req: AuthedRequest, res) => {
  const result = await pool.query(
    `SELECT d.id, d.filename, v.id AS version_id, v.version, v.status,
            v.page_count, v.scanned_page_warning, v.error_message, v.created_at
     FROM documents d
     JOIN document_versions v ON v.document_id = d.id
     WHERE d.id = $1 AND d.owner_id = $2
     ORDER BY v.version DESC
     LIMIT 1`,
    [req.params.id, req.userId]
  );
  if (result.rows.length === 0) return res.status(404).json({ error: "Document not found" });
  res.json({ document: result.rows[0] });
});

/**
 * Fast upload: store file + create processing version, return immediately.
 * Parse / OCR / embed run in the background (see processDocumentVersion).
 */
router.post("/upload", upload.single("file"), async (req: AuthedRequest, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "No file uploaded" });

  if (extensionOf(file.originalname) === ".doc") {
    unlinkQuiet(file.path);
    return res.status(400).json({
      error: "Legacy .doc is not supported. Please save the file as .docx and upload again.",
    });
  }

  const kind = detectUploadKind(file.originalname, file.mimetype);
  if (!kind) {
    unlinkQuiet(file.path);
    return res.status(400).json({ error: ALLOWED_UPLOAD_HINT });
  }

  let versionId: string | null = null;
  let documentId: string | null = null;
  let nextVersion = 1;
  let storagePath: string | null = null;

  try {
    const buffer = fs.readFileSync(file.path);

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

    storagePath = await saveUpload(
      req.userId!,
      file.originalname,
      buffer,
      contentTypeFor(kind)
    );
    unlinkQuiet(file.path);

    const versionInsert = await pool.query(
      `INSERT INTO document_versions
         (document_id, owner_id, version, storage_path, status, is_active)
       VALUES ($1, $2, $3, $4, 'processing', false)
       RETURNING id`,
      [documentId, req.userId, nextVersion, storagePath]
    );
    versionId = versionInsert.rows[0].id;

    // Respond before heavy work.
    res.status(202).json({
      document: {
        id: documentId,
        filename: file.originalname,
        version: nextVersion,
        versionId,
        status: "processing",
        kind,
      },
      message: "Upload accepted. Parsing and embedding continue in the background.",
    });

    // Fire-and-forget ingest (errors mark version failed).
    void processDocumentVersion({
      ownerId: req.userId!,
      documentId: documentId!,
      versionId: versionId!,
      buffer,
      kind,
    });
  } catch (err) {
    console.error("Upload failed:", err);
    unlinkQuiet(file?.path);
    if (storagePath) await deleteStored(storagePath).catch(() => {});
    if (!res.headersSent) {
      res.status(500).json({ error: "Upload failed" });
    }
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
