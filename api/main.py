"""
Standalone health entrypoint for the student-portal API folder.

Production on Render uses the Node service in `frontend/server.mjs`, which
serves the UI and implements /auth + /api/student/* locally (the platform
upstream does not expose student routes yet).

This module remains for local smoke checks / future Docker packaging of a
Python sidecar — it does not import the monorepo.
"""

from __future__ import annotations

from fastapi import FastAPI

app = FastAPI(title="DKAI Student Portal API", version="1.0.0")


@app.get("/api/student-portal/health")
def student_portal_health():
    return {
        "ok": True,
        "service": "student-portal-api",
        "note": "Render production backend is frontend/server.mjs + studentApiRoutes.mjs",
    }


@app.get("/")
def root():
    return student_portal_health()


__all__ = ["app"]
