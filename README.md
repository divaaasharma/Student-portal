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

# Student Portal Backend

Standalone folder for the **student API**.

| Piece | Location |
|-------|----------|
| Source of truth (unchanged) | `src/modules/student/` |
| Segregated mirror | `student-portal/backend/modules/student/` |
| Slim API entry | `student-portal/backend/app.py` |

`app.py` mounts only:

- `/auth/*` (login / logout / session)
- `/api/student/*` (workspace, community, chats, analyser, search, cases, research, study, anatomy, voice)
- community moderation + faculty community routers
- `/api/student-portal/health`

Runtime loads student routers from **`src.modules.student`** (same SQLAlchemy metadata as the main app). The mirror is the segregated copy for packaging/review — refresh it after monorepo edits.

Shared dependencies (`src.auth`, `src.database`, `src.llm`, `src.services.*`) still load from the monorepo.

## Layout

```
student-portal/backend/
  app.py                 # FastAPI entry (student + auth only)
  modules/student/       # mirrored student package (for segregation)
  scripts/sync_from_monorepo.sh
  Dockerfile
  .env.example
  README.md
```

## Important

- **Does not modify** `src/modules/student/`.
- After changing student code in the monorepo, refresh the mirror:

```bash
bash student-portal/backend/scripts/sync_from_monorepo.sh
```

## Run locally

From the monorepo root (venv activated, `.env` loaded as usual):

```bash
uvicorn app:app --app-dir student-portal/backend --host 127.0.0.1 --port 8001
```

Health check: `http://127.0.0.1:8001/api/student-portal/health`

Point the student frontend at this API with:

```bash
REACT_APP_API_URL=http://127.0.0.1:8001
```

## Docker / Render

From the monorepo root (needs full repo for shared auth/DB/LLM):

```bash
docker build -f student-portal/backend/Dockerfile -t dkai-student-backend .
docker run --env-file .env -p 8001:8000 dkai-student-backend
```

On Render: Web Service, Docker runtime, dockerfile `student-portal/backend/Dockerfile`, context `.` (repo root). Set `DATABASE_URL`, `SECRET_KEY`, `REDIS_URL`, `STUDENT_PORTAL_CORS_ORIGINS=https://dkai-student-portal.onrender.com`, and the same AI/LiveKit secrets the main API uses.

Pair with the frontend edge (`student-portal/frontend`) and set that service’s `STUDENT_API_UPSTREAM` to this backend’s public URL (e.g. `https://dkai-student-backend.onrender.com`). See `student-portal/README.md`.
