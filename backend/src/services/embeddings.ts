const USE_MOCK = process.env.USE_MOCK_AI !== "false";
const DIM = 1536;

// Deterministic mock embedding: hashes the text into a fixed-dim vector so that
// identical/similar text yields similar (not random) vectors — good enough to
// exercise the full retrieval pipeline (upload -> embed -> store -> cosine search)
// without any API key. Replaced by real OpenAI embeddings when USE_MOCK_AI=false.
function mockEmbedding(text: string): number[] {
  const vec = new Array(DIM).fill(0);
  const words = text.toLowerCase().split(/\W+/).filter(Boolean);
  for (const w of words) {
    let h = 0;
    for (let i = 0; i < w.length; i++) h = (h * 31 + w.charCodeAt(i)) >>> 0;
    const idx = h % DIM;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

async function realEmbedding(text: string): Promise<number[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  const resp = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model: "text-embedding-3-small", input: text }),
  });
  if (!resp.ok) throw new Error(`OpenAI embeddings error: ${resp.status} ${await resp.text()}`);
  const data = await resp.json();
  return data.data[0].embedding;
}

export async function embed(text: string): Promise<number[]> {
  if (USE_MOCK) return mockEmbedding(text);
  return realEmbedding(text);
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  // Real OpenAI endpoint supports batching; mock just maps. Kept simple/sequential
  // for the mock path and batched for the real path to limit request count.
  if (USE_MOCK) return texts.map(mockEmbedding);
  const apiKey = process.env.OPENAI_API_KEY;
  const resp = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model: "text-embedding-3-small", input: texts }),
  });
  if (!resp.ok) throw new Error(`OpenAI embeddings error: ${resp.status} ${await resp.text()}`);
  const data = await resp.json();
  return data.data.map((d: any) => d.embedding);
}
