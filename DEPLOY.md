# Deploying DocChat live

Stack: **Neon (Postgres + pgvector)** → **GitHub Actions → Docker Hub → Render (backend)** → **Vercel (frontend)** → **S3 (PDFs)**.

You need accounts on Neon, Render, Vercel, Docker Hub, plus the AWS keys already in local `.env`.

---

## 0. Push this repo to GitHub

From the project root (after committing):

```bash
git push -u origin main
```

Repo expected: `https://github.com/srinu2020/irallens-chat-docs`

---

## 0b. CI/CD + Docker Hub (recommended)

Workflow: [`.github/workflows/backend-ci-cd.yml`](.github/workflows/backend-ci-cd.yml)

On every push to `main` that touches `backend/`:

1. Build `backend/Dockerfile`
2. Push `DOCKERHUB_USERNAME/docchat-backend:latest` (+ short SHA tag)
3. POST your Render **Deploy Hook** so Render pulls the new image

### Docker Hub

1. Create account at https://hub.docker.com  
2. Create a repo named `docchat-backend` (public is simplest for Render free)  
3. Account Settings → Security → **New Access Token** (Read & Write)

### GitHub secrets

Repo → **Settings** → **Secrets and variables** → **Actions**:

| Secret | Value |
|---|---|
| `DOCKERHUB_USERNAME` | your Docker Hub username |
| `DOCKERHUB_TOKEN` | the access token |
| `RENDER_DEPLOY_HOOK` | from Render (see below) |

### Render service (image from registry)

1. New → **Web Service** → **Deploy an existing image from a registry**  
   **or** edit your current service → Settings → change image to:  
   `docker.io/<DOCKERHUB_USERNAME>/docchat-backend:latest`
2. If the Hub repo is **private**, add Docker Hub credentials under Render registry auth.
3. Paste env from `render.env` (gitignored) via **Add from .env**.
4. Settings → **Deploy Hook** → Create → copy URL into GitHub secret `RENDER_DEPLOY_HOOK`.

Health check path: `/health`.

First time: push a backend change (or **Actions** → **Backend CI/CD** → **Run workflow**) so the image exists, then deploy on Render.

---

## 1. Database — Neon (pgvector)

1. Go to https://neon.tech → create a project (region close to you or to Render).
2. Copy the connection string (`DATABASE_URL`, use the **pooled** or direct URL Neon shows).
3. In Neon **SQL Editor**, run:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

You do **not** need to paste all migrations by hand — the backend runs `ensureSchema()` on boot and applies `backend/src/migrations/*.sql`.

> Prefer Neon/Supabase over Render’s free Postgres: that plan often cannot enable `pgvector`.

---

## 2. Backend — Render

Prefer **§0b CI/CD + Docker Hub** (prebuilt image). Fallback without CI:

1. https://dashboard.render.com → **New** → **Web Service** from the GitHub repo (Docker build).
2. Root Directory = `backend`.
3. Set environment variables:

| Key | Value |
|---|---|
| `DATABASE_URL` | Neon connection string (override Blueprint DB if needed) |
| `GOOGLE_API_KEY` | same as local `.env` |
| `USE_MOCK_AI` | `false` |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` |
| `JWT_SECRET` | long random string (or let Render generate) |
| `FRONTEND_URL` | your Vercel URL (set after step 3; update + redeploy) |
| `S3_BUCKET` | `virallens-docchat-uploads-prod` |
| `S3_REGION` | `eu-north-1` |
| `AWS_ACCESS_KEY_ID` | from IAM |
| `AWS_SECRET_ACCESS_KEY` | from IAM |
| `ENABLE_OCR` | `true` |
| `PORT` | `4000` |

4. Deploy. Wait until **Live**.
5. Open `https://<your-service>.onrender.com/health` → should return `{"ok":true}`.
6. Logs should show `Storage: S3 bucket=virallens-docchat-uploads-prod` and `Schema ensured`.

**Note:** Render free tier spins down after idle; first request can take ~30–60s.

---

## 3. Frontend — Vercel

1. https://vercel.com → **Add New** → **Project** → import the same GitHub repo.
2. **Root Directory** = `frontend` (important).
3. Framework: Next.js (auto).
4. Environment variable:

| Key | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://<your-service>.onrender.com` (no trailing slash) |

5. Deploy. Copy the Vercel URL (e.g. `https://….vercel.app`).

---

## 4. Wire CORS

Back on Render → backend → Environment:

- Set `FRONTEND_URL` = your Vercel URL (e.g. `https://your-app.vercel.app`)
- Save → redeploy backend

Without this, the browser blocks API calls from the live site.

---

## 5. Smoke test

1. Open the Vercel URL → Sign up → Upload a PDF.
2. Confirm the file appears in S3 (`virallens-docchat-uploads-prod` → Objects).
3. Ask a question → citations should appear.
4. Thumbs down should succeed (answer_logs).

---

## Checklist

- [ ] Code pushed to GitHub  
- [ ] Neon project + `CREATE EXTENSION vector`  
- [ ] Render backend live + `/health` ok  
- [ ] S3 + Gemini env vars set on Render  
- [ ] Vercel frontend with `NEXT_PUBLIC_API_URL`  
- [ ] `FRONTEND_URL` on Render = Vercel URL  
- [ ] Upload visible in S3  

---

## Local fallback

Default Compose uses **Neon** via `DATABASE_URL` in `.env` (no local Postgres).

```bash
docker compose up --build
```

Optional local pgvector instead of Neon:

```bash
# In .env set DATABASE_URL=postgresql://postgres:postgres@db:5432/chatdocs
docker compose --profile local-db up --build
```

See `README.md`. Do **not** use `docker compose down -v` unless you want to wipe the local DB volume.
