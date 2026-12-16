# DKAI Student Portal

Self-contained student academic workspace (React UI + Node student API), separate from the doctor/patient CRM UI.

| Resource | URL |
|----------|-----|
| **Live portal** | https://dkai-student-portal.onrender.com |
| **Login** | https://dkai-student-portal.onrender.com/login |
| **Register** | https://dkai-student-portal.onrender.com/register |
| **Health check** | https://dkai-student-portal.onrender.com/api/student-portal/health |
| **3D Anatomy** | https://dkai-student-portal.onrender.com/student/anatomy |
| **GitHub repo** | https://github.com/pkumari-dkaitech/Student-portal |
| **Render service** | https://dashboard.render.com/web/srv-dcgjadbncjis7391qts0 |
| **Render Postgres** | https://dashboard.render.com/d/dpg-dch11d8m7kps73b7lsdg-a |
| **Render Key Value** | https://dashboard.render.com/r/red-dch11fhksfps7385cjp0 |
| **Platform upstream** | https://health.dkaitech.com |

```
Student-portal/
  frontend/     React (Vite) student UI + anatomy models + Node API (server.mjs)
  api/          Optional Python entrypoint / Dockerfile (monorepo-style)
  render.yaml   Render Blueprint (single Node web service)
```

## What is included

| Area | Contents |
|------|----------|
| UI | Dashboard, communities, chats, analyser, search, cases, research, study, 3D anatomy, voice assistant, settings |
| Auth | Student register/login + `sp_session` httpOnly cookie |
| Assets | `public/models/anatomy/*.glb`, `public/draco/gltf/*` (Draco decoder), `anatomyCatalog.json` |
| API | Local Node routes in `server.mjs` + `studentApiRoutes.mjs` (`/auth/*`, `/api/student/*`) |

## Live Render stack

| Piece | Name / ID | Notes |
|-------|-----------|--------|
| Web | `dkai-student-portal` (`srv-dcgjadbncjis7391qts0`) | UI + local student API on one hostname |
| Postgres | `dkai-student-db` (`dpg-dch11d8m7kps73b7lsdg-a`) | Accounts + community when `DATABASE_URL` is set |
| Key Value | `dkai-student-redis` (`red-dch11fhksfps7385cjp0`) | Optional Redis-compatible store |
| Disk | `student-data` → `/var/data` | File fallback + `STUDENT_DATA_DIR` |
| Upstream | `API_UPSTREAM=https://health.dkaitech.com` | Non-student `/auth` + `/api` only |

**Primary URL:** https://dkai-student-portal.onrender.com  

**Health (expect `ok: true`):**  
https://dkai-student-portal.onrender.com/api/student-portal/health

Example:

```json
{
  "ok": true,
  "service": "dkai-student-portal",
  "student_api": "local",
  "accounts": "postgres",
  "upstream": "https://health.dkaitech.com"
}
```

## Local development

### Frontend + local Node API (matches Render)

```bash
cd frontend
cp .env.example .env   # leave REACT_APP_API_URL empty
npm install
npm run dev            # http://127.0.0.1:3000
# production-like:
npm run build && npm run serve
```

### Optional: monorepo Python API

When developing against the full DKai Health Platform:

```bash
cd /path/to/DKai_Helath_Platform
source .venv/bin/activate
uvicorn src.api.server:app --host 127.0.0.1 --port 8000
```

Or the segregated student backend only:

```bash
uvicorn app:app --app-dir student-portal/backend --host 127.0.0.1 --port 8001
# health: http://127.0.0.1:8001/api/student-portal/health
```

Point the frontend with `REACT_APP_API_URL=http://127.0.0.1:8001` (or leave empty when Vite proxies to `:8000`).

Sign in with a **student** account. Non-student logins are rejected.

## Sync from monorepo UI

From the monorepo (if you keep a sync script):

```bash
bash student-portal/scripts/sync-from-monorepo.sh
```

Refresh anatomy catalog JSON from the monorepo serializers:

```bash
# from DKai_Helath_Platform root, venv on
python frontend/export-anatomy-catalog.py --out /path/to/Student-portal/frontend/anatomyCatalog.json
```

Standalone glue stays local: `App.tsx`, `Login.tsx`, `AuthContext`, `client.ts`, `server.mjs`, `studentApiRoutes.mjs`.

## Deploy on Render

### Blueprint (recommended)

1. Push this repo: https://github.com/pkumari-dkaitech/Student-portal  
2. Render: **New → Blueprint** → select the repo → `render.yaml`  
3. Service **dkai-student-portal** builds `frontend/`, serves the UI, and runs the local student backend (`server.mjs` + `studentApiRoutes.mjs`)

Dashboard: https://dashboard.render.com/web/srv-dcgjadbncjis7391qts0

### Useful live paths

| Path | URL |
|------|-----|
| Home / dashboard | https://dkai-student-portal.onrender.com/ |
| Sign in | https://dkai-student-portal.onrender.com/login |
| Create account | https://dkai-student-portal.onrender.com/register |
| Health | https://dkai-student-portal.onrender.com/api/student-portal/health |
| Anatomy studio | https://dkai-student-portal.onrender.com/student/anatomy |
| Communities | https://dkai-student-portal.onrender.com/student/community |
| Voice assistant | https://dkai-student-portal.onrender.com/student/voice-assistant |
| Sample GLB | https://dkai-student-portal.onrender.com/models/anatomy/cardiovascular.glb |
| Draco WASM | https://dkai-student-portal.onrender.com/draco/gltf/draco_decoder.wasm |

### Env vars (web service)

| Key | Purpose |
|-----|---------|
| `ELEVENLABS_API_KEY` | **Preferred** natural TTS (Rachel / Sarah / Jessica / Bella, or a cloned voice) |
| `ELEVENLABS_VOICE_NAME` | `rachel` (default), `sarah`, `jessica`, or `bella` |
| `ELEVENLABS_VOICE_ID` | Optional raw ElevenLabs voice id (overrides name preset) |
| `ELEVENLABS_MODEL_ID` | Optional model (default `eleven_turbo_v2_5`) |
| `ELEVENLABS_STABILITY` / `SIMILARITY` / `STYLE` / `SPEED` | Tone knobs (calm tutor defaults: `0.52` / `0.75` / `0.18` / `0.92`) |
| `OPENAI_API_KEY` | Richer AVA / anatomy answers + TTS fallback (`nova`) |
| `AVA_SYSTEM_PROMPT` | Full Ava prompt override (`{{name}}`, `{{institution}}`, `{{course_year}}`, `{{interests}}`, `{{voice_name}}`) |
| `AVA_TONE_PROMPT` | Extra tone lines |
| `AVA_TTS_VOICE` | OpenAI TTS fallback voice (default `nova`) |
| `AVA_TTS_MODEL` | OpenAI TTS model (default `tts-1-hd`) |
| `AVA_TTS_SPEED` | OpenAI speaking rate (default `0.9`) |
| `AVA_VOICE_NAME` | Spoken name (default `Ava`) |
| `API_UPSTREAM` | Non-student platform routes (default `https://health.dkaitech.com`) |
| `DATABASE_URL` / `POSTGRES_URL` | Postgres accounts + community |
| `STUDENT_DATA_DIR` | Disk path (default `/var/data`) |
| `REACT_APP_API_URL` | **Leave empty** so cookies stay same-origin |

### Optional Python backend on Render

If you also run the monorepo Docker student API:

| Piece | Typical URL |
|-------|-------------|
| Student UI edge | https://dkai-student-portal.onrender.com |
| Python backend | https://dkai-student-backend.onrender.com |
| Backend health | https://dkai-student-backend.onrender.com/api/student-portal/health |

Set the frontend edge `STUDENT_API_UPSTREAM` (or nginx upstream) to the backend public URL. For the **current** Blueprint, student APIs are **local Node** on the portal host — no separate backend URL is required.

## Notes

- On Render, student APIs are **self-contained in this repo** (Node). Platform upstream does not need `/api/student/*` for the portal to work.
- Cookie sessions use `sp_session` (httpOnly, Secure, SameSite=Lax) on https://dkai-student-portal.onrender.com — same-origin, no cross-site CORS for student auth.
- Anatomy GLBs are Draco-compressed; `public/draco/gltf/*` must be deployed (do not SPA-fallback those paths to `index.html`).
- Keep GLBs in git LFS or sync before build if your host strips large binaries.
