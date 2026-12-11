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
| "I upload a newer version, I can't have answers coming from the old one." | Same filename creates a new `document_versions` row. The previous active version stays live until the new one finishes processing; only then is the new version marked `is_active=true` and the old one deactivated. Retrieval uses active+ready versions only. |
| "My files are long PDFs full of tables, not neat text." | Parsing uses `pdfjs-dist` positional extraction (row/column gaps → `|` separators for simple tables). Near-empty pages fall back to OCR (`pdftoppm` + tesseract) when `ENABLE_OCR=true`. Still heuristic — see Risks. |
| "Half my documents were written by other people, I don't always know what's in them." | No assumption is made about document content; chunking and retrieval are content-agnostic. The chat UI always shows citations so the user can verify an answer against the source even for documents they didn't write. |
| "When I delete something, I expect it to be gone." | Document delete removes the logical document, all versions, chunks/embeddings, and files on disk. Account delete (`DELETE /api/auth/account`) removes the user row (CASCADE) plus all stored files. |

## What I chose not to build, and why

- **No model fine-tuning yet.** The practical path is: tune retrieval/chunking on real PDFs → improve extraction → log bad answers (`answer_logs` + thumbs) → only then fine-tune on corrected pairs. Fine-tuning before retrieval is solid usually wastes money on a broken pipeline.
- **No multi-document cross-referencing UI** (e.g. "compare doc A and doc B") — the RAG pipeline retrieves across all of a user's current documents by default, which covers most of this already, but there's no dedicated UI for explicit multi-doc comparison.
- **No fine-grained sharing/collaboration** (teams, shared folders) — the brief says documents are private per-person; adding sharing would add real complexity (ACLs) for a feature nobody asked for in the brief.
- **No streaming token-by-token UI** — answers return as a single response. Streaming is a nice UX improvement but orthogonal to correctness, and I prioritized retrieval quality and citation correctness over response-streaming polish.
- **No background job queue for ingestion** — parsing/embedding happens synchronously in the upload request. Fine for the documents this will be tested with; a real product would move this to a queue (see Risks).

## Biggest risks

1. **Table extraction is heuristic.** pdfjs position reconstruction + OCR works for simple grids / scanned pages but will mangle complex merged-cell tables. Production would use layout-aware Document AI.
2. **Synchronous ingestion blocks the request** for large PDFs (OCR especially). A multi-hundred-page scan could time out. Production fix: background job + polling for "ready" status.
3. **Embedding mock vs. real provider mismatch.** By default this repo runs with deterministic mock embeddings and a mock LLM (no API keys required to evaluate it end-to-end). Retrieval quality with real embeddings will differ — see "Running with real AI providers" below.
4. **No rate limiting / abuse protection** on upload or chat endpoints — fine for a take-home, not for production.
5. **Chunking is LangChain recursive character splitting per page.** Tunable via `RAG_CHUNK_*`, but it still doesn't understand table structure — complex grids can still split mid-row.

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
| Embed | `GoogleGenerativeAIEmbeddings` (`gemini-embedding-001` → 768-d) / mock | Stored in `document_chunks` |
| Retrieve | Custom `OwnerScopedPgVectorRetriever` (`BaseRetriever`) | SQL filters `owner_id` + active ready versions |
| Answer | `ChatGoogleGenerativeAI` (`gemini-3.5-flash-lite` free tier) | Untrusted excerpts delimited; empty → refuse; sources in `message_sources` |

- **Auth**: email/password, bcrypt + JWT (httpOnly cookie). Account deletion supported.
- **Schema**: `users`, `documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, `message_sources`, `answer_logs`.
- **Upload**: multipart → S3 (if `S3_BUCKET` set) or local disk → parse (+ OCR on empty pages) → LangChain chunk → embed → activate version only after success.
- **Query**: owner-scoped pgvector over active versions; Gemini answers from excerpts only; citations persisted to `message_sources`; every turn logged to `answer_logs`.
- **Delete**: document delete and account delete hard-remove DB rows + files.

## Improving answer quality (practical path)

1. **Tune retrieval / chunking** via env (no code change): `RAG_TOP_K`, `RAG_MAX_DISTANCE`, `RAG_DISTANCE_BAND`, `RAG_CHUNK_SIZE`, `RAG_CHUNK_OVERLAP`. Restart backend after changes.
2. **Extraction**: `ENABLE_OCR=true` (default) runs tesseract on near-empty pages; table-ish text uses pdfjs x/y grouping.
3. **Log bad answers**: every chat writes `answer_logs` (question, retrieved chunks + distances, answer, refused). Thumbs up/down in the UI set `feedback` / `feedback_note` for later export.
4. **Eval before fine-tune**: with compose up, `cd backend && npm run eval` uploads a tiny fixture PDF and checks hit + refuse cases. Re-run after knob changes.
5. **Fine-tune last**: export thumbs-down rows with corrected answers only once retrieval consistently passes eval on your real PDFs.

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

See [`DEPLOY.md`](DEPLOY.md): Neon (pgvector) + Render (Docker backend) + Vercel (frontend) + S3 uploads. `vercel.json` / `render.yaml` are in the repo.

## AI tooling

See `CLAUDE.md` for the main prompts/rules used, and `AI_NOTES.md` for a concrete place the AI was wrong and how it was caught.
