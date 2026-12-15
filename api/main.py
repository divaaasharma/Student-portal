"""
Student Portal API entrypoint.

The student routers live in the monorepo (`src/modules/student/*`) and depend on
shared auth + database. This module re-exports that application so Render (or
any host) can start a dedicated student API process from the repo root:

  uvicorn student-portal.api.main:app --host 0.0.0.0 --port $PORT

For a shared backend, run the main app and point the student frontend at it with
REACT_APP_API_URL instead.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.api.server import app  # noqa: E402


@app.get("/api/student-portal/health")
def student_portal_health():
    return {"ok": True, "service": "student-portal-api"}


__all__ = ["app"]
