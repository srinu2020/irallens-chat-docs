import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Document } from "@langchain/core/documents";
import { ragConfig } from "../config/rag";
import { ParsedPage } from "./parse";
import { UploadKind } from "./filetype";

export interface Chunk {
  page: number;
  index: number;
  content: string;
}

// LangChain splitter per page — keeps page citations. Tunable via RAG_CHUNK_*.
export async function chunkPages(
  pages: ParsedPage[],
  kind: UploadKind = "pdf"
): Promise<Chunk[]> {
  // Larger chunks for dense CSVs so free-tier embed RPM stays workable.
  const chunkSize = kind === "csv" ? Math.max(ragConfig.chunkSize, 1800) : ragConfig.chunkSize;
  const chunkOverlap =
    kind === "csv" ? Math.min(ragConfig.chunkOverlap, 150) : ragConfig.chunkOverlap;
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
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
