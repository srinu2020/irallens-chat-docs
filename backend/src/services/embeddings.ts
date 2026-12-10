import { Embeddings } from "@langchain/core/embeddings";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

const USE_MOCK = process.env.USE_MOCK_AI !== "false";
// gemini-embedding-001 with Matryoshka truncate to 768 (matches schema).
export const EMBEDDING_DIM = 768;
const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";

function mockVector(text: string): number[] {
  const vec = new Array(EMBEDDING_DIM).fill(0);
  const words = text.toLowerCase().split(/\W+/).filter(Boolean);
  for (const w of words) {
    let h = 0;
    for (let i = 0; i < w.length; i++) h = (h * 31 + w.charCodeAt(i)) >>> 0;
    const idx = h % EMBEDDING_DIM;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

class MockEmbeddings extends Embeddings {
  constructor() {
    super({});
  }
  async embedDocuments(documents: string[]): Promise<number[][]> {
    return documents.map(mockVector);
  }
  async embedQuery(document: string): Promise<number[]> {
    return mockVector(document);
  }
}

function getEmbeddings(): Embeddings {
  if (USE_MOCK) return new MockEmbeddings();
  return new GoogleGenerativeAIEmbeddings({
    model: EMBEDDING_MODEL,
    apiKey: process.env.GOOGLE_API_KEY,
    outputDimensionality: EMBEDDING_DIM,
  });
}

const embeddings = getEmbeddings();

export async function embed(text: string): Promise<number[]> {
  return embeddings.embedQuery(text);
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  return embeddings.embedDocuments(texts);
}
