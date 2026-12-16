"""
DKAI Student Portal API — standalone FastAPI entry.

Student domain code is segregated under:

  student-portal/backend/modules/student/   (mirror of src/modules/student)

Runtime imports use the monorepo package `src.modules.student` so SQLAlchemy
metadata is not registered twice. Refresh the mirror with:

  bash student-portal/backend/scripts/sync_from_monorepo.sh

Shared auth/DB/LLM still come from the monorepo. Run from the repo root:

  uvicorn app:app --app-dir student-portal/backend --host 127.0.0.1 --port 8001
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent
MONOREPO_ROOT = BACKEND_ROOT.parents[1]

if str(MONOREPO_ROOT) not in sys.path:
    sys.path.insert(0, str(MONOREPO_ROOT))

os.environ.setdefault("APP_ENV", os.environ.get("APP_ENV", "local"))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.api.auth_router import router as auth_router
from src.modules.student.router import router as student_portal_router
from src.modules.student.evidence_router import router as student_evidence_router
from src.modules.student.research_companion_router import router as student_research_companion_router
from src.modules.student.student_assistant_router import router as student_assistant_router
from src.modules.student.community_realtime import router as community_events_router
from src.modules.student.community_moderation_student import router as community_moderation_student_router
from src.modules.student.community_moderation_admin import router as community_moderation_admin_router
from src.modules.student.community_moderation_realtime import router as community_moderation_realtime_router
from src.modules.student.faculty_community_router import router as faculty_community_router

app = FastAPI(
    title="DKAI Student Portal API",
    version="1.0.0",
    description="Student academic workspace API (auth + /api/student/*).",
)

origins = [
    origin.strip()
    for origin in os.environ.get(
        "STUDENT_PORTAL_CORS_ORIGINS",
        "http://127.0.0.1:3000,http://localhost:3000",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(student_portal_router)
app.include_router(student_evidence_router)
app.include_router(student_research_companion_router)
app.include_router(student_assistant_router)
app.include_router(community_events_router)
app.include_router(community_moderation_student_router)
app.include_router(community_moderation_admin_router)
app.include_router(community_moderation_realtime_router)
app.include_router(faculty_community_router)


@app.get("/api/student-portal/health")
def health():
    return {
        "ok": True,
        "service": "student-portal-backend",
        "student_mirror": str(BACKEND_ROOT / "modules" / "student"),
    }
