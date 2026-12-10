# AI working notes for this repo

This project was built with Claude as the primary coding assistant. These are
the rules/prompts that shaped the build, kept here so the process is auditable.

## Ground rules given to the assistant

- Build the full stack specified: Next.js + Tailwind frontend, Express
  backend, TypeScript throughout. Everything else (DB, vector store, LLM
  provider) is my choice — justify the choice in the README.
- Every one of the six user quotes in the brief needs a traceable answer in
  the README: which part of the code addresses it, not just a claim.
- Privacy is non-negotiable: every DB query that touches documents or chunks
  must filter by the authenticated user's `owner_id`. No endpoint should be
  able to return another user's data, even by accident (e.g. guessing a
  document ID).
- Versioning: re-uploading a file with the same name must retire the old
  version from retrieval, not just append to it. Old chunks can stay in the
  table for audit, but must never be returned to the "current" query.
- Delete must be a real, hard delete — file, chunk rows, and document row,
  not a `deleted_at` flag.
- Don't hide failure: if retrieval finds nothing relevant, say so instead of
  letting the model improvise an answer.
- Make it runnable without API keys (mock embeddings + mock LLM), but make
  swapping in real keys a one-line env var change, not a code change.
- Be honest in the README about what was deliberately left out and the
  biggest real risks — a take-home that claims no weaknesses is less
  trustworthy than one that names them.

## Main prompts used (paraphrased, chronological)

1. "Scaffold a monorepo: /frontend (Next.js+Tailwind), /backend
   (Express+TS), docker-compose with Postgres+pgvector. One command should
   start the whole thing."
2. "Design the schema: users, documents with an owner_id and a
   version/superseded model, chunks with page numbers and a vector column.
   Every future query must be able to filter by owner_id and by
   superseded=false."
3. "Write the upload pipeline: parse PDF text per-page, detect pages that
   look like scanned images (near-zero extracted text) and flag them rather
   than silently dropping them, chunk with overlap, embed, and store. If a
   document with the same filename already exists for this user, mark the
   old one superseded and insert a new version — don't just add duplicate
   chunks."
4. "Write the chat endpoint: embed the question, retrieve top-k chunks
   scoped to this user and non-superseded documents, pass ONLY those chunks
   to the model, and return citations (filename, page, snippet) alongside
   the answer. If nothing clears a relevance threshold, say so instead of
   guessing."
5. "Make embeddings and the LLM call swappable behind USE_MOCK_AI, with the
   mock path deterministic (not random) so retrieval can be verified
   end-to-end without API keys. Use LangChain for chunking
   (RecursiveCharacterTextSplitter), embeddings (OpenAIEmbeddings), a
   custom BaseRetriever for owner-scoped pgvector search, and
   ChatAnthropic for answers — keep privacy/versioning filters in our SQL."
6. "Write the README against the six user quotes specifically — each one
   needs its own row explaining the actual mechanism, not generic text."

## Where this file would differ from a real Cursor/Claude Code setup

In an actual IDE-integrated session, these same rules would live in a
`.cursor/rules` file or a `CLAUDE.md` read automatically at the start of each
session, rather than being restated per-prompt. The content above is what
such a rules file would contain.
