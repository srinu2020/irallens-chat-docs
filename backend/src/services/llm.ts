export interface RetrievedChunk {
  content: string;
  page: number | null;
  filename: string;
}

const USE_MOCK = process.env.USE_MOCK_AI !== "false";

// Mock: makes it obvious this is NOT a real model answer, but still demonstrates
// grounded behavior — it literally quotes back the retrieved snippets rather than
// inventing anything, so the citation pipeline can be verified end-to-end offline.
function mockAnswer(question: string, chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) {
    return "I couldn't find anything in your documents relevant to that question, so I won't guess. Try rephrasing, or check that the right document is uploaded.";
  }
  const top = chunks[0];
  return (
    `[MOCK MODE — set USE_MOCK_AI=false with real API keys for a real answer]\n\n` +
    `Based on "${top.filename}" (page ${top.page ?? "?"}), the most relevant passage says: ` +
    `"${top.content.slice(0, 200)}${top.content.length > 200 ? "..." : ""}"\n\n` +
    `(${chunks.length} relevant passage${chunks.length > 1 ? "s" : ""} found across your documents.)`
  );
}

async function realAnswer(question: string, chunks: RetrievedChunk[]): Promise<string> {
  if (chunks.length === 0) {
    return "I couldn't find anything in your documents relevant to that question, so I won't guess. Try rephrasing, or check that the right document is uploaded.";
  }
  const context = chunks
    .map((c, i) => `[${i + 1}] (${c.filename}, page ${c.page ?? "?"})\n${c.content}`)
    .join("\n\n");
  const system =
    "You answer ONLY using the provided document excerpts. If the excerpts do not contain the answer, say so explicitly instead of guessing. Cite which excerpt number(s) you used for each claim.";
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY || "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-5",
      max_tokens: 1024,
      system,
      messages: [
        {
          role: "user",
          content: `Document excerpts:\n\n${context}\n\nQuestion: ${question}`,
        },
      ],
    }),
  });
  if (!resp.ok) throw new Error(`Anthropic API error: ${resp.status} ${await resp.text()}`);
  const data = await resp.json();
  return data.content?.[0]?.text ?? "No answer generated.";
}

export async function answerFromChunks(question: string, chunks: RetrievedChunk[]): Promise<string> {
  if (USE_MOCK) return mockAnswer(question, chunks);
  return realAnswer(question, chunks);
}
