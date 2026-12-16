# DKAI Student Portal 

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
| Assets | `public/models/anatomy/*.glb`, `public/draco/gltf/*` (Draco decoder), + full `frontend/anatomyCatalog.json` |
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

### Blueprint (recommended)

1. Push this repo to GitHub.
2. In Render: **New → Blueprint** → select the repo → `render.yaml`.
3. Service **dkai-student-portal** builds `frontend/`, serves the UI, and runs the **local student backend** (`server.mjs` + `studentApiRoutes.mjs`):
   - `POST /auth/register/student`, `POST /auth/login`
   - Full `/api/student/*` (community, workspace, AVA, cases, study, anatomy lists, …)
4. Optional env on the web service:
   - `OPENAI_API_KEY` — richer AVA / anatomy answers + sweet female cloud TTS (`shimmer`)
   - `AVA_SYSTEM_PROMPT` — full Ava system-prompt override (supports `{{name}}`, `{{institution}}`, `{{course_year}}`, `{{interests}}`, `{{voice_name}}`)
   - `AVA_TONE_PROMPT` — extra tone lines appended to the default sweet-female prompt
   - `AVA_TTS_VOICE` — OpenAI TTS voice (default `shimmer`)
   - `AVA_VOICE_NAME` — spoken name (default `Ava`)
   - `API_UPSTREAM` — only for non-student platform routes (default `https://health.dkaitech.com`)
5. Student accounts persist on the Render disk at `/var/data`.

Health check: `GET /api/student-portal/health`

### Local API against the monorepo (optional)

When developing against the full Python platform:

```bash
cd /path/to/DKai_Helath_Platform
source .venv/bin/activate
uvicorn src.api.server:app --host 127.0.0.1 --port 8000
```

Leave `REACT_APP_API_URL` empty so Vite proxies `/auth` + `/api` to port 8000.

## Notes

- On Render, student APIs are **self-contained in this repo** (Node). The platform upstream does not need `/api/student/*` for the portal to work.
- Cookie sessions use the `sp_session` httpOnly cookie on the same Render hostname (no cross-site CORS issues for student auth).
- Anatomy GLBs are ~22 MB; keep them in git LFS or sync before build if your host strips large binaries.

# Student-portal
