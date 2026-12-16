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
