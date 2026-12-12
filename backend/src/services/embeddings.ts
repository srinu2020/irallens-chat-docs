import { Embeddings } from "@langchain/core/embeddings";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

const USE_MOCK = process.env.USE_MOCK_AI !== "false";
// gemini-embedding-001 with Matryoshka truncate to 768 (matches schema).
export const EMBEDDING_DIM = 768;
const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";

/**
 * Free-tier Gemini embed RPM is ~100 requests/min (each text often counts).
 * Defaults stay under that: 10 embeds every 7.5s ≈ 80/min.
 */
const EMBED_BATCH_SIZE = Math.max(1, Number(process.env.EMBED_BATCH_SIZE || 10));
const EMBED_BATCH_PAUSE_MS = Math.max(0, Number(process.env.EMBED_BATCH_PAUSE_MS || 7500));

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertValidVectors(vectors: number[][], expected: number): void {
  if (vectors.length !== expected) {
    throw new Error(`Embedding count mismatch: got ${vectors.length}, expected ${expected}`);
  }
  for (let i = 0; i < vectors.length; i++) {
    const v = vectors[i];
    if (!v || v.length !== EMBEDDING_DIM) {
      throw new Error(
        `Invalid embedding at index ${i} (dim=${v?.length ?? 0}). ` +
          `Gemini free-tier rate limits often cause empty vectors — retry shortly.`
      );
    }
  }
}

async function embedDocumentsWithRetry(texts: string[], attempts = 6): Promise<number[][]> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const vectors = await embeddings.embedDocuments(texts);
      assertValidVectors(vectors, texts.length);
      return vectors;
    } catch (err) {
      lastErr = err as Error;
      // One-by-one fallback for small multi-doc batches that partially fail.
      if (texts.length > 1 && attempt >= 1) {
        const singles: number[][] = [];
        for (const t of texts) {
          singles.push(...(await embedDocumentsWithRetry([t], Math.max(2, attempts - attempt))));
          if (EMBED_BATCH_PAUSE_MS) await sleep(EMBED_BATCH_PAUSE_MS);
        }
        return singles;
      }
      const delay = Math.min(30_000, 1500 * Math.pow(2, attempt));
      console.warn(
        `embedDocuments retry ${attempt + 1}/${attempts} in ${delay}ms: ${lastErr.message}`
      );
      await sleep(delay);
    }
  }
  throw lastErr || new Error("Embedding failed");
}

export async function embed(text: string): Promise<number[]> {
  if (USE_MOCK) return mockVector(text);
  const vectors = await embedDocumentsWithRetry([text]);
  return vectors[0];
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (USE_MOCK) return texts.map(mockVector);

  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
    const vectors = await embedDocumentsWithRetry(slice);
    out.push(...vectors);
    console.log(`Embedded ${Math.min(i + EMBED_BATCH_SIZE, texts.length)}/${texts.length}`);
    if (i + EMBED_BATCH_SIZE < texts.length && EMBED_BATCH_PAUSE_MS) {
      await sleep(EMBED_BATCH_PAUSE_MS);
    }
  }
  return out;
}
