import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

export interface RetrievedChunk {
  content: string;
  page: number | null;
  filename: string;
}

const USE_MOCK = process.env.USE_MOCK_AI !== "false";

const REFUSAL =
  "I couldn't find anything in your documents relevant to that question, so I won't guess. Try rephrasing, or check that the right document is uploaded.";

// Free-tier Gemini Flash (new AI Studio keys often only get 3.5-flash-lite family).
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

function mockAnswer(_question: string, chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) return REFUSAL;
  const top = chunks[0];
  return (
    `[MOCK MODE — set USE_MOCK_AI=false with GOOGLE_API_KEY for a real Gemini answer]\n\n` +
    `Based on "${top.filename}" (page ${top.page ?? "?"}), the most relevant passage says: ` +
    `"${top.content.slice(0, 200)}${top.content.length > 200 ? "..." : ""}"\n\n` +
    `(${chunks.length} relevant passage${chunks.length > 1 ? "s" : ""} found across your documents.)`
  );
}

async function langchainAnswer(question: string, chunks: RetrievedChunk[]): Promise<string> {
  if (chunks.length === 0) return REFUSAL;

  const context = chunks
    .map((c, i) => `[${i + 1}] (${c.filename}, page ${c.page ?? "?"})\n${c.content}`)
    .join("\n\n");

  const model = new ChatGoogleGenerativeAI({
    model: GEMINI_MODEL,
    apiKey: process.env.GOOGLE_API_KEY,
    maxOutputTokens: 1024,
    temperature: 0,
  });

  const response = await model.invoke([
    new SystemMessage(
      "You answer ONLY using the provided document excerpts. If the excerpts do not contain the answer, say so explicitly instead of guessing. Cite which excerpt number(s) you used for each claim."
    ),
    new HumanMessage(`Document excerpts:\n\n${context}\n\nQuestion: ${question}`),
  ]);

  const content = response.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : "text" in part ? String(part.text ?? "") : ""))
      .join("");
  }
  return "No answer generated.";
}

export async function answerFromChunks(question: string, chunks: RetrievedChunk[]): Promise<string> {
  if (USE_MOCK) return mockAnswer(question, chunks);
  return langchainAnswer(question, chunks);
}
