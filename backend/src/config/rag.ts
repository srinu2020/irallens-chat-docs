// Tunable RAG knobs — change via env without code edits, then re-run eval.

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

const useRealAi = process.env.USE_MOCK_AI === "false";

export const ragConfig = {
  // Retrieval
  topK: num("RAG_TOP_K", 8),
  maxDistance: num("RAG_MAX_DISTANCE", useRealAi ? 0.42 : 0.75),
  distanceBand: num("RAG_DISTANCE_BAND", 0.12),

  // Chunking
  chunkSize: num("RAG_CHUNK_SIZE", 1000),
  chunkOverlap: num("RAG_CHUNK_OVERLAP", 200),

  // Extraction
  enableOcr: process.env.ENABLE_OCR !== "false",
  ocrDpi: num("OCR_DPI", 200),
  emptyPageChars: num("EMPTY_PAGE_CHARS", 10),
};

export function logRagConfig(): void {
  console.log(
    `RAG config: topK=${ragConfig.topK} maxDistance=${ragConfig.maxDistance} ` +
      `chunk=${ragConfig.chunkSize}/${ragConfig.chunkOverlap} ocr=${ragConfig.enableOcr}`
  );
}
