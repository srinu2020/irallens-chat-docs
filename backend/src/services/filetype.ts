/** Allowed upload kinds for DocChat ingest. */

export type UploadKind = "pdf" | "csv" | "docx";

const EXT_KIND: Record<string, UploadKind> = {
  ".pdf": "pdf",
  ".csv": "csv",
  ".docx": "docx",
};

const MIME_KIND: Record<string, UploadKind> = {
  "application/pdf": "pdf",
  "text/csv": "csv",
  "application/csv": "csv",
  "text/plain": "csv", // some browsers send CSV as text/plain
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "docx", // occasionally mislabeled .docx
};

export function extensionOf(filename: string): string {
  const i = filename.lastIndexOf(".");
  return i >= 0 ? filename.slice(i).toLowerCase() : "";
}

export function detectUploadKind(filename: string, mimetype?: string): UploadKind | null {
  const ext = extensionOf(filename);
  if (ext === ".doc") return null; // legacy .doc not supported — ask for .docx
  if (EXT_KIND[ext]) return EXT_KIND[ext];
  if (mimetype && MIME_KIND[mimetype]) {
    // Don't trust text/plain alone without a .csv extension.
    if (mimetype === "text/plain" && ext !== ".csv") return null;
    if (mimetype === "application/msword" && ext !== ".docx") return null;
    return MIME_KIND[mimetype];
  }
  return null;
}

export function contentTypeFor(kind: UploadKind): string {
  switch (kind) {
    case "pdf":
      return "application/pdf";
    case "csv":
      return "text/csv";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
}

export const ALLOWED_UPLOAD_HINT =
  "Supported files: PDF, CSV, and Word (.docx). Legacy .doc is not supported — save as .docx.";
