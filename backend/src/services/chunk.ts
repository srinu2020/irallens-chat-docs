import { ParsedPage } from "./parse";

export interface Chunk {
  page: number;
  index: number;
  content: string;
}

const CHUNK_SIZE = 800;
const OVERLAP = 150;

// Fixed-size sliding-window chunking with overlap, kept per-page so every
// chunk can be cited back to an exact page number. Simple and predictable,
// at the cost of sometimes splitting a table mid-row (documented risk).
export function chunkPages(pages: ParsedPage[]): Chunk[] {
  const chunks: Chunk[] = [];
  let globalIndex = 0;
  for (const page of pages) {
    const text = page.text;
    if (!text.trim()) continue;
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + CHUNK_SIZE, text.length);
      const content = text.slice(start, end).trim();
      if (content) {
        chunks.push({ page: page.page, index: globalIndex++, content });
      }
      if (end === text.length) break;
      start = end - OVERLAP;
    }
  }
  return chunks;
}
