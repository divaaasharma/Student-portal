# DKAI Student Portal (standalone)

Self-contained folder for shipping the student academic workspace separately from the doctor/patient CRM UI.

```
student-portal/
  frontend/     React (Vite) student UI + anatomy models
  api/          Entrypoint + Dockerfile that runs monorepo student/auth APIs
  scripts/      Sync copies from dkai-react-frontend
  render.yaml   Render Blueprint (static site + API)
```

## What is included

| Area | Contents |
|------|----------|
| UI | Dashboard, communities, chats, analyser, search, cases, research, study, 3D anatomy, voice assistant, settings |
| Auth | Student login page + cookie session client |
| Assets | `public/models/anatomy/*.glb` |
| API | Reuses `src/modules/student/*` + `/auth/*` from the monorepo |

## Local development

### 1. API (monorepo root)

```bash
cd /path/to/DKai_Helath_Platform
source .venv/bin/activate
uvicorn src.api.server:app --host 127.0.0.1 --port 8000
# or: uvicorn student-portal.api.main:app --host 127.0.0.1 --port 8000
```

### 2. Student frontend

```bash
cd student-portal/frontend
cp .env.example .env   # leave REACT_APP_API_URL empty for Vite proxy
npm install
npm run dev            # http://127.0.0.1:3000
```

Sign in with a **student** account. Non-student logins are rejected.

## Sync after monorepo UI changes

```bash
bash student-portal/scripts/sync-from-monorepo.sh
```

This refreshes `pages/StudentPortal`, `api/student.ts`, moderation client, theme, CSS, and anatomy GLBs. Standalone glue (`App.tsx`, `Login.tsx`, `AuthContext`, `client.ts`) is kept.

## Deploy on Render

### Option A — Blueprint

1. Push this repo to GitHub/GitLab.
2. In Render: **New → Blueprint** → select the repo → `student-portal/render.yaml`.
3. Set secrets on **dkai-student-api**: `DATABASE_URL`, and the same env vars your main API needs (LLM keys, Redis, LiveKit, etc.).
4. After both services are live:
   - API: set `STUDENT_PORTAL_CORS_ORIGINS` to the Static Site URL (and ensure the monorepo CORS allowlist includes it if required).
   - Web: set `REACT_APP_API_URL` to the API URL (rebuild the static site after changing build-time env).

### Option B — Frontend only (fastest)

1. Create a **Static Site** with root `student-portal/frontend`.
2. Build: `npm ci && npm run build`
3. Publish: `build`
4. Rewrite all routes to `/index.html`.
5. Set `REACT_APP_API_URL` to your **existing** production API that already serves `/api/student/*` and `/auth/*`.

### Option C — Docker API

From the monorepo root:

```bash
docker build -f student-portal/api/Dockerfile -t dkai-student-api .
docker run --env-file .env -p 8000:8000 dkai-student-api
```

## Notes

- The API is not a full rewrite: student features share the monorepo database, auth cookies, and AI providers.
- Cookie auth across different Render hostnames needs correct `CORS` + cookie `SameSite`/`Secure` settings on the shared auth stack.
- Anatomy GLBs are ~22 MB; keep them in git LFS or sync before build if your host strips large binaries.

# Student-portal
