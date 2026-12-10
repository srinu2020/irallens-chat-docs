import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Document } from "@langchain/core/documents";
import { ragConfig } from "../config/rag";
import { ParsedPage } from "./parse";

export interface Chunk {
  page: number;
  index: number;
  content: string;
}

// LangChain splitter per page — keeps page citations. Tunable via RAG_CHUNK_*.
export async function chunkPages(pages: ParsedPage[]): Promise<Chunk[]> {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: ragConfig.chunkSize,
    chunkOverlap: ragConfig.chunkOverlap,
    separators: ["\n\n", "\n•", "\n|", "\n-", "\n", ". ", " | ", " ", ""],
  });

  const chunks: Chunk[] = [];
  let globalIndex = 0;

  for (const page of pages) {
    if (!page.text.trim()) continue;
    const docs: Document[] = await splitter.createDocuments(
      [page.text],
      [{ page: page.page, usedOcr: page.usedOcr }]
    );
    for (const doc of docs) {
      const content = doc.pageContent.trim();
      if (!content) continue;
      chunks.push({ page: page.page, index: globalIndex++, content });
    }
  }

  return chunks;
}
