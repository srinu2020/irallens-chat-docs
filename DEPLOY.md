# Deploying live

This repo is deploy-ready but deploying it requires your own Vercel/Render
(or equivalent) accounts and API keys — I can't create those or click
"deploy" myself. Below is the exact path.

## 1. Database: Postgres with pgvector

Render's free managed Postgres does **not** reliably support the `pgvector`
extension. Two good options:

- **Neon** (https://neon.tech) — free tier, pgvector supported, run:
  ```sql
  CREATE EXTENSION IF NOT EXISTS vector;
  ```
  then paste `backend/src/migrations/001_init.sql` into the Neon SQL editor.
- **Supabase** (https://supabase.com) — free tier, pgvector enabled via
  Database > Extensions > vector, then run the same migration in the SQL editor.

Either way you end up with a `DATABASE_URL` connection string.

## 2. Backend: Render (or Railway/Fly.io)

Using `render.yaml` in this repo (Render Blueprints):
1. Push this repo to GitHub.
2. In Render: New > Blueprint > point at the repo. It reads `render.yaml`.
3. Replace the `chatdocs-db` database with your Neon/Supabase `DATABASE_URL`
   (set it directly as an env var on the backend service instead of the
   `fromDatabase` reference, since Render's own Postgres won't have pgvector).
4. Set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `USE_MOCK_AI=false` in the
   Render dashboard's environment variables (marked `sync: false` so they're
   not committed to the repo).
5. Deploy. Note the resulting backend URL, e.g. `https://chatdocs-backend.onrender.com`.

## 3. Frontend: Vercel

1. In Vercel: New Project > import this repo > set **Root Directory** to `frontend`.
2. `vercel.json` in the repo already sets the build/install commands.
3. Add an environment variable `NEXT_PUBLIC_API_URL` = your Render backend URL
   from step 2.
4. Deploy.

## 4. CORS

The backend's CORS config in `backend/src/index.ts` currently allows requests
based on whether `NEXT_PUBLIC_API_URL` is set. For a stricter production
setup, replace that with an explicit allow-list of your deployed Vercel URL.

## Local-only fallback

If you'd rather just hand over one command (no live hosting), `docker compose
up --build` from the repo root runs the full stack locally — see `README.md`.
