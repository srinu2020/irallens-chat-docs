# Chat With Your Documents

Upload your own documents (PDFs, including ones with tables), and ask questions
about them in plain language. Answers are grounded only in your own, current
documents, and every answer cites exactly where it came from.

Built for the ViralLens take-home. TypeScript throughout: Next.js + Tailwind
frontend, Express backend, Postgres + pgvector for storage and retrieval.

## Why it's built this way (the user quotes, answered)

| What users said | How this app handles it |
|---|---|
| "A wrong answer is worse than no answer, I need to see where each answer came from." | Every answer is generated **only** from retrieved chunks, and the API refuses to answer if retrieval finds nothing relevant above a similarity threshold. Every answer ships with citations: document name, page number, and the exact snippet used. |
| "My documents are private, nobody else should see them or anything from them." | Every document, chunk and embedding row is scoped to `owner_id`. Every query (`documents`, `chunks`, vector search) filters by `owner_id = req.userId` from the authenticated session — there is no cross-user endpoint. Passwords are bcrypt-hashed; sessions are JWT. |
| "I upload a newer version, I can't have answers coming from the old one." | Uploading a file with the same filename for the same user creates a new `document` row with an incremented `version`, and marks the previous version `superseded = true`. Retrieval always filters `superseded = false`. Superseded chunks are kept (for audit) but never retrieved. |
| "My files are long PDFs full of tables, not neat text." | Parsing uses `pdf-parse` for text plus `pdfjs-dist` positional extraction to reconstruct simple tables row-by-row (see `backend/src/services/parse.ts`). This is a best-effort heuristic, not a full table-structure model — see Risks below. |
| "Half my documents were written by other people, I don't always know what's in them." | No assumption is made about document content; chunking and retrieval are content-agnostic. The chat UI always shows citations so the user can verify an answer against the source even for documents they didn't write. |
| "When I delete something, I expect it to be gone." | Delete hard-removes the current document **and every superseded version of the same filename** for that user: storage files, `chunks` rows, and `documents` rows in one transaction. Nothing is soft-deleted. See `backend/src/routes/documents.ts`. |

## What I chose not to build, and why

- **No OCR for scanned/image-only PDFs.** Out of scope for 48 hours; the app detects pages with ~0 extracted text and flags them in the upload response ("N pages may be scanned images") rather than silently losing content.
- **No multi-document cross-referencing UI** (e.g. "compare doc A and doc B") — the RAG pipeline retrieves across all of a user's current documents by default, which covers most of this already, but there's no dedicated UI for explicit multi-doc comparison.
- **No fine-grained sharing/collaboration** (teams, shared folders) — the brief says documents are private per-person; adding sharing would add real complexity (ACLs) for a feature nobody asked for in the brief.
- **No streaming token-by-token UI** — answers return as a single response. Streaming is a nice UX improvement but orthogonal to correctness, and I prioritized retrieval quality and citation correctness over response-streaming polish.
- **No background job queue for ingestion** — parsing/embedding happens synchronously in the upload request. Fine for the documents this will be tested with; a real product would move this to a queue (see Risks).

## Biggest risks

1. **Table extraction is heuristic.** `pdf-parse`/`pdfjs` text-position reconstruction works for simple grids but will mangle complex merged-cell tables. A production version would use a dedicated table-extraction model (e.g. layout-aware OCR/Document AI).
2. **Synchronous ingestion blocks the request** for large PDFs. A multi-hundred-page document could time out the HTTP request. Production fix: background job + polling/webhook for "ready" status.
3. **Embedding mock vs. real provider mismatch.** By default this repo runs with deterministic mock embeddings and a mock LLM (no API keys required to evaluate it end-to-end). Retrieval quality with real embeddings will differ — see "Running with real AI providers" below.
4. **No rate limiting / abuse protection** on upload or chat endpoints — fine for a take-home, not for production.
5. **Chunking is LangChain recursive character splitting per page.** Better than a naive fixed window, but it still doesn't understand table structure — complex grids can still split mid-row and hurt retrieval on tabular PDFs.

## Architecture

```
frontend (Next.js) --> backend (Express) --> Postgres + pgvector
                                           --> LangChain (split / embed / retrieve / LLM)
                                           --> Gemini embeddings (or mock)
                                           --> Gemini Flash Lite via LangChain (or mock)
```

RAG pieces use **LangChain** components; product rules (privacy, versioning, citations) stay in our code:

| Step | LangChain component | Our code |
|---|---|---|
| Chunk | `RecursiveCharacterTextSplitter` | Per-page so citations keep page numbers |
| Embed | `GoogleGenerativeAIEmbeddings` (`gemini-embedding-001` → 768-d) / mock | Stored in our `chunks` table |
| Retrieve | Custom `OwnerScopedPgVectorRetriever` (`BaseRetriever`) | SQL filters `owner_id` + `superseded = false` |
| Answer | `ChatGoogleGenerativeAI` (`gemini-3.5-flash-lite` free tier) | Prompt only gets retrieved chunks; empty → refuse |

- **Auth**: email/password, bcrypt + JWT (httpOnly cookie).
- **Upload**: multipart upload -> parse -> LangChain chunk (~800 chars, 150 overlap, page-tagged) -> embed -> store.
- **Versioning**: same filename + same owner -> new version row, old marked `superseded`.
- **Query**: LangChain retriever embeds the question, runs pgvector cosine search scoped to this user and current docs, then `ChatAnthropic` answers from those chunks only.
- **Delete**: transactional hard delete of all versions + chunks + files.

## Running it locally (one command)

Requirements: Docker + Docker Compose.

```bash
cp .env.example .env
docker compose up --build
# If you previously ran compose with different DB credentials, reset the volume once:
# docker compose down -v && docker compose up --build
```

- Frontend: http://localhost:3000
- Backend: http://localhost:4000
- Postgres (with pgvector): localhost:5433 (host port; container uses 5432)

This runs with **mock embeddings and a mock LLM by default** (`USE_MOCK_AI=true` in `.env.example`), so it works immediately with no API keys — sign up, upload a PDF, and ask questions; you'll get deterministic, clearly-labeled mock answers with real citations drawn from your real retrieved chunks (retrieval itself is real; only the embedding vectors and final answer text are mocked).

### Running with real AI providers (Gemini free tier)

Set in `.env`:
```
USE_MOCK_AI=false
GOOGLE_API_KEY=your-google-ai-studio-key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```
Then `docker compose up --build` again. Embeddings use LangChain `GoogleGenerativeAIEmbeddings`; answers use LangChain `ChatGoogleGenerativeAI`.

**Important:** never commit `.env`. If a key was pasted into chat or a ticket, rotate it in Google AI Studio.

## Deploying live

See `DEPLOY.md` for step-by-step Vercel (frontend) + Render (backend + Postgres) instructions, plus `vercel.json` / `render.yaml` already in the repo.

## AI tooling

See `CLAUDE.md` for the main prompts/rules used, and `AI_NOTES.md` for a concrete place the AI was wrong and how it was caught.
