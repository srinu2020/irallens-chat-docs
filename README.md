# DocChat — Chat With Your Documents

**ViralLens take-home.** A private RAG chat app: upload PDFs → ask questions → get answers grounded **only** in *your* current files, with page citations — or a clear refusal when retrieval finds nothing relevant.

| | |
|---|---|
| **Live app** | https://irallens-chat-docs-lyart.vercel.app |
| **API** | https://virallens-chat-docs-5a6w.onrender.com |
| **Health** | https://virallens-chat-docs-5a6w.onrender.com/health → `{"ok":true}` |
| **Repo** | https://github.com/srinu2020/irallens-chat-docs |

> **Cold start:** API is on Render **free tier**. After ~15 min idle it *can* sleep; the first request may take **30–60s**. Open `/health` once, then use the app. Frontend (Vercel) does not sleep.  
> A GitHub Action (`.github/workflows/keep-alive.yml`) pings `/health` every ~10 minutes to reduce sleep during review — not 100% guaranteed on free tier.

---

## 1. What this product does

1. Sign up / log in (email + password, JWT httpOnly cookie).
2. Upload a PDF (tables OK; scanned pages get OCR when text is missing). Upload returns quickly (`202`); parse/OCR/embed continue in the background while the UI polls until `ready`.
3. Chat in a ChatGPT-style UI (`/dashboard`, chats at `/dashboard/c/[id]`).
4. Answers include **sources** (filename, page, snippet).
5. Same filename uploaded again = **new version**; retrieval uses only the active version.
6. Delete document or account = **hard delete** (DB + S3 file).
7. Thumbs up/down on answers → stored in `answer_logs` for later tuning (not fine-tuned yet).

**Non-goals (intentional):** team sharing, streaming tokens, fine-tuning, Redis/Bull job queues (ingest is in-process after `202`).

---

## 2. Try it in 5 minutes (reviewer checklist)

1. Open the **live app** → Sign up (password ≥ 8 characters).
2. Attach a PDF → wait until it finishes processing.
3. Ask something **in** the PDF → you should see an answer + **Sources**.
4. Ask something **not** in the PDF → you should get a refusal, not a hallucinated answer.
5. Upload the **same filename** again with different content → questions should reflect the new version.
6. Optional: thumbs down on a weak answer (logged server-side).

If the UI hangs on first click after idle, wait for Render to wake (or hit `/health` first).

---

## 3. How it works (end-to-end)

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  Vercel UI  │────▶│  Render Express  │────▶│ Neon + pgvector │
│  Next.js    │     │  + LangChain     │     │  chunks/embeds  │
└─────────────┘     └────────┬─────────┘     └─────────────────┘
                             │
                    ┌────────┴────────┐
                    │ S3 (PDFs)       │
                    │ Gemini embed/LLM│
                    └─────────────────┘
```

### Upload path (async)

`POST /api/documents/upload` → store PDF on **S3** → insert version `status=processing` → **HTTP 202** immediately → background job (`services/ingest.ts`): parse (+ OCR) → chunk → embed → activate `ready`. UI polls `GET /api/documents/:id` until ready/failed.

### Ask path

`POST /api/chat` → embed question → pgvector search **filtered by `owner_id` + active ready versions** → if nothing under distance threshold → refuse → else Gemini answers **only from those chunks** → citations + `answer_logs` row.

Privacy and versioning filters live in **our SQL**, not in the LLM prompt.

---

## 4. Brief requirements → where they live

| User / brief need | Mechanism | Code / schema |
|---|---|---|
| Wrong answer worse than none; show sources | Retrieve-then-generate; refuse below threshold; return citations | `services/retriever.ts`, `services/llm.ts`, `routes/chat.ts` |
| Private docs | Every query scoped to authenticated `owner_id` | `middleware/auth.ts`, all document/chunk SQL |
| Re-upload same name = new version only | `document_versions`; activate after success; retrieval ignores inactive | `routes/documents.ts`, migrations |
| Tables / messy PDFs | pdfjs x/y rows; OCR fallback | `services/parse.ts`, `services/ocr.ts` |
| Hard delete | Delete rows + S3/local object | `routes/documents.ts`, `routes/auth.ts`, `services/storage.ts` |
| Runnable without keys | `USE_MOCK_AI=true` deterministic mock embed + LLM | `services/embeddings.ts`, `services/llm.ts` |

---

## 5. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 14 + Tailwind (Vercel) | Fast UI, ChatGPT-like routes |
| Backend | Express + TypeScript (Render Docker) | Simple API; OCR binaries in image |
| DB | Neon Postgres + pgvector | Managed vector search; free tier with extension |
| Files | AWS S3 `virallens-docchat-uploads-prod` | Durable uploads; key `{userId}/{uuid}-{file}` |
| AI | Gemini Flash Lite + embedding-001 via LangChain | Free-tier friendly; swappable with mock |
| Deploy CD | GitHub `main` → Render auto-build Dockerfile | No separate Docker Hub pipeline |

---

## 6. Repo map

```
/
├── frontend/                 # Next.js app (Vercel root directory = frontend)
│   └── app/                  # pages: /, /login, /signup, /dashboard, /dashboard/c/[id]
├── backend/
│   ├── Dockerfile            # Node 22 + poppler + tesseract
│   ├── src/
│   │   ├── routes/           # auth, documents, chat, conversations
│   │   ├── services/         # parse, ocr, chunk, embeddings, retriever, llm, storage
│   │   ├── config/rag.ts     # RAG_* / OCR env knobs
│   │   └── migrations/       # 001–004 (users → versions → chats → answer_logs)
│   └── src/scripts/eval-retrieval.ts
├── docker-compose.yml        # local: frontend + backend (+ optional local-db profile)
├── DEPLOY.md                 # Neon / Render / Vercel / S3 steps
├── .env.example              # documented env vars (no secrets)
└── CLAUDE.md / AI_NOTES.md   # how the assistant was used
```

---

## 7. Data model (short)

- **users** — email, bcrypt password  
- **documents** — one logical file per `(owner_id, filename)`  
- **document_versions** — `version`, `storage_path` (S3 URI or local), `status`, `is_active`  
- **document_chunks** — page, text, embedding vector, `owner_id`  
- **conversations / messages / message_sources** — chat history + citations  
- **answer_logs** — question, retrieved chunks + distances, answer, refused, thumbs feedback  

Schema is applied automatically on API boot (`ensureSchema()`).

---

## 8. Main API surface

All `/api/*` (except signup/login) require the auth cookie.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/signup` / `/login` / `/logout` | Auth |
| DELETE | `/api/auth/account` | Hard-delete account |
| GET/POST/DELETE | `/api/documents` … | List, upload PDF, delete |
| GET | `/api/documents/suggestions` | Question chips after upload |
| GET/POST/DELETE | `/api/conversations` … | Chat list / load / delete |
| POST | `/api/chat` | Ask; returns `answer`, `citations`, `messageId` |
| POST | `/api/chat/feedback` | Thumbs up/down on an assistant message |
| GET | `/health` | Liveness JSON |

---

## 9. Tunable RAG / OCR (env)

| Variable | Role |
|---|---|
| `RAG_TOP_K` | How many vector hits to consider |
| `RAG_MAX_DISTANCE` | Cosine distance ceiling (stricter = lower) |
| `RAG_DISTANCE_BAND` | Keep hits near the best score |
| `RAG_CHUNK_SIZE` / `RAG_CHUNK_OVERLAP` | Splitter size |
| `ENABLE_OCR` / `OCR_DPI` | Scanned-page fallback |
| `USE_MOCK_AI` | `true` = no API keys; `false` = Gemini |
| `S3_BUCKET` / `S3_REGION` + AWS keys | File storage (omit → local disk) |

Eval (against a running API): `cd backend && npm run eval`.

---

## 10. Run locally

```bash
cp .env.example .env
# Fill DATABASE_URL, JWT_SECRET; optionally GOOGLE_API_KEY, S3_*
docker compose up --build
```

- UI http://localhost:3000 · API http://localhost:4000  

Compose uses `DATABASE_URL` from `.env` (Neon in production).  
Optional local Postgres: `docker compose --profile local-db up --build` with  
`DATABASE_URL=postgresql://postgres:postgres@db:5432/chatdocs`.

Never commit `.env` or `render.env`.

Deploy details: [`DEPLOY.md`](DEPLOY.md).

---

## 11. Honest limits

1. Table layout is heuristic; complex merged cells still fail.  
2. Huge scans still take wall-clock time in the background; free Render may kill long jobs if the dyno sleeps mid-ingest.  
3. Render free cold starts (called out above).  
4. No rate limiting / abuse protection.  
5. Fine-tuning not done — logging + eval first.

---

## 12. AI-assisted development

Rules/prompts used while building: [`CLAUDE.md`](CLAUDE.md).  
A concrete miss + fix: [`AI_NOTES.md`](AI_NOTES.md).
