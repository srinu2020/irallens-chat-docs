import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Document } from "@langchain/core/documents";
import { ParsedPage } from "./parse";

export interface Chunk {
  page: number;
  index: number;
  content: string;
}

const CHUNK_SIZE = 800;
const OVERLAP = 150;

// LangChain RecursiveCharacterTextSplitter, applied per-page so every chunk
// keeps a page citation. Preferential splits on paragraphs/newlines before
// hard character cuts.
export async function chunkPages(pages: ParsedPage[]): Promise<Chunk[]> {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: CHUNK_SIZE,
    chunkOverlap: OVERLAP,
  });

  const chunks: Chunk[] = [];
  let globalIndex = 0;

  for (const page of pages) {
    if (!page.text.trim()) continue;
    const docs: Document[] = await splitter.createDocuments(
      [page.text],
      [{ page: page.page }]
    );
    for (const doc of docs) {
      const content = doc.pageContent.trim();
      if (!content) continue;
      chunks.push({ page: page.page, index: globalIndex++, content });
    }
  }

  return chunks;
}
