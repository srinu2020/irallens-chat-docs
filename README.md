# DocChat — Chat With Your Documents

Upload your own PDFs (including tables / scanned pages), ask questions in plain
language, and get answers **only** from your current documents — with page
citations, or an honest “I couldn’t find that.”

Built for the ViralLens take-home. TypeScript throughout: Next.js + Tailwind
frontend, Express backend, Neon Postgres + pgvector, Gemini (or mock AI), S3 for files.

---

## Live demo (for reviewers)

| | URL |
|---|---|
| **Web app** | https://irallens-chat-docs-lyart.vercel.app |
| **API status** | https://virallens-chat-docs-5a6w.onrender.com |
| **Health check** | https://virallens-chat-docs-5a6w.onrender.com/health |

### Cold start (please read)

The API runs on **Render’s free tier**. After ~15 minutes of idle time the
service sleeps. The **first request can take 30–60+ seconds** while it wakes.
If signup/upload looks stuck, wait once, or open the health URL above first,
then retry the app.

Vercel (frontend) stays warm; only the Render backend sleeps.

### Suggested walkthrough

1. Open the **Web app** → **Sign up** (any email/password ≥ 8 chars).
2. Upload a PDF (resume / policy / table-ish doc works well).
3. Ask a question grounded in the file → expect an answer **with sources**.
4. Ask something unrelated → expect a **refusal**, not a guess.
5. Re-upload the **same filename** → new version; answers should use the new one.
6. Optional: thumbs down on a bad answer (logged for tuning).

Source repo: https://github.com/srinu2020/irallens-chat-docs

---

## Stack (what’s deployed)

```
Vercel (Next.js UI)
    → Render (Express API, Docker, Git auto-deploy on push to main)
        → Neon (Postgres + pgvector)
        → AWS S3 (PDF storage: virallens-docchat-uploads-prod)
        → Google Gemini (embeddings + answers; USE_MOCK_AI=false in prod)
```

| Concern | Choice |
|---|---|
| Frontend | Next.js 14 + Tailwind on **Vercel** |
| Backend | Express + TypeScript Docker on **Render** (auto-deploy from GitHub) |
| Database | **Neon** Postgres + `pgvector` |
| Files | **S3** (`eu-north-1`), unique key per upload `{ownerId}/{uuid}-{filename}` |
| LLM / embeddings | Gemini `gemini-3.5-flash-lite` + `gemini-embedding-001` via LangChain |
| Local fallback | `docker compose up --build` (uses `DATABASE_URL` from `.env`; optional `--profile local-db`) |

Full deploy notes: [`DEPLOY.md`](DEPLOY.md).

---

## Why it's built this way (the user quotes, answered)

| What users said | How this app handles it |
|---|---|
| "A wrong answer is worse than no answer, I need to see where each answer came from." | Answers are generated **only** from retrieved chunks. If nothing clears the distance threshold, the API refuses instead of guessing. Citations include filename, page, and snippet. |
| "My documents are private, nobody else should see them or anything from them." | Every document/chunk/query is scoped by `owner_id` from the JWT session. No cross-user access by guessing IDs. |
| "I upload a newer version, I can't have answers coming from the old one." | Same filename → new `document_versions` row. Old version stays active until the new one finishes; then new becomes `is_active` and retrieval ignores the old. |
| "My files are long PDFs full of tables, not neat text." | `pdfjs-dist` positional extraction (simple table columns). Near-empty pages → OCR (`pdftoppm` + tesseract) when `ENABLE_OCR=true`. |
| "Half my documents were written by other people, I don't always know what's in them." | Content-agnostic chunking/retrieval; UI always shows citations for verification. |
| "When I delete something, I expect it to be gone." | Hard delete of document versions, chunks, and S3/local files. Account delete cascades DB + stored files. |

---

## Architecture (RAG)

```
Upload PDF → parse (+ OCR) → LangChain chunk → embed → pgvector
Ask question → embed → owner-scoped retrieve → Gemini answers from excerpts only → citations
```

| Step | LangChain | Our rules |
|---|---|---|
| Chunk | `RecursiveCharacterTextSplitter` | Per-page (keeps page citations); knobs `RAG_CHUNK_*` |
| Embed | `GoogleGenerativeAIEmbeddings` / mock | Stored on `document_chunks` |
| Retrieve | Custom `OwnerScopedPgVectorRetriever` | SQL: `owner_id` + active ready versions; `RAG_MAX_DISTANCE` / band |
| Answer | `ChatGoogleGenerativeAI` / mock | Excerpts only; empty → refuse; `message_sources` + `answer_logs` |

**Quality loop (no fine-tune yet):** tunable retrieval → OCR/tables → log Q/chunks/answer + thumbs → `npm run eval` in `backend/` → fine-tune only after that.

---

## What I deliberately left out

- Model fine-tuning (premature until retrieval is solid on real PDFs).
- Multi-doc “compare A vs B” UI (retrieval already spans the user’s active docs).
- Sharing / teams (brief is per-user private).
- Token streaming UI.
- Background ingestion queue (sync upload is enough for take-home sizes).
- Separate Docker Hub CI (Render Git auto-deploy is the CD path).

## Biggest risks

1. Table extraction is heuristic; complex merged cells still break.
2. Large/scanned PDFs can slow or time out sync upload/OCR.
3. Free Render cold starts (see Live demo).
4. No rate limits on upload/chat (take-home scope).
5. Chunker doesn’t understand table structure.

---

## Running locally

Requirements: Docker + Docker Compose. Copy env and start:

```bash
cp .env.example .env
# Set DATABASE_URL (Neon or local), JWT_SECRET, and optionally GOOGLE_API_KEY / S3_*
docker compose up --build
```

- App: http://localhost:3000  
- API: http://localhost:4000  

By default compose uses **`DATABASE_URL` from `.env`** (Neon in the deployed setup).  
Optional local Postgres: set URL to `postgresql://postgres:postgres@db:5432/chatdocs` and run  
`docker compose --profile local-db up --build`.

Mock AI (no keys): `USE_MOCK_AI=true`.  
Real Gemini: `USE_MOCK_AI=false` + `GOOGLE_API_KEY=…`.

Retrieval eval (API must be up): `cd backend && npm run eval`.

**Never commit `.env` / `render.env`.**

---

## AI tooling notes

See `CLAUDE.md` for build rules/prompts, and `AI_NOTES.md` for a place the assistant was wrong and how it was caught.
