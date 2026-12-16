"""OpenAlex lookup for the evidence core.

Every displayed work is re-fetched by id. Search hits that do not resolve are
dropped. Calls stop at the daily budget so a free key cannot be exhausted
silently.
"""

from __future__ import annotations

import json
import os
import time
from datetime import date
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

class OpenAlexError(Exception):
    """Base error safe to show to students."""


class OpenAlexUnavailable(OpenAlexError):
    pass


class OpenAlexBudgetExceeded(OpenAlexError):
    pass


_USAGE = {"day": "", "count": 0}
API = "https://api.openalex.org"


def reset_budget_for_tests() -> None:
    _USAGE["day"] = ""
    _USAGE["count"] = 0


def _charge() -> None:
    today = date.today().isoformat()
    if _USAGE["day"] != today:
        _USAGE["day"] = today
        _USAGE["count"] = 0
    try:
        limit = int(os.getenv("OPENALEX_DAILY_BUDGET", "80"))
    except ValueError:
        limit = 80
    if _USAGE["count"] >= max(limit, 1):
        raise OpenAlexBudgetExceeded("The daily OpenAlex budget is used. Try again tomorrow.")
    _USAGE["count"] += 1


def _auth_params() -> dict[str, str]:
    key = (os.getenv("OPENALEX_API_KEY") or "").strip()
    mailto = (os.getenv("OPENALEX_MAILTO") or "").strip()
    if key:
        return {"api_key": key}
    if mailto:
        return {"mailto": mailto}
    raise OpenAlexUnavailable("Set OPENALEX_API_KEY before searching papers.")


def _get(path: str, params: dict[str, str]) -> dict:
    _charge()
    auth = _auth_params()
    query = urlencode({**auth, **params})
    ua = f"DKAI-EvidenceCore/1.0 (mailto:{auth['mailto']})" if "mailto" in auth else "DKAI-EvidenceCore/1.0"
    request = Request(
        f"{API}{path}?{query}",
        headers={"Accept": "application/json", "User-Agent": ua},
    )
    for attempt in range(2):
        try:
            with urlopen(request, timeout=20) as response:
                payload = json.loads(response.read().decode("utf-8"))
            break
        except HTTPError as exc:
            if exc.code == 404:
                raise
            if exc.code == 429 and attempt == 0:
                time.sleep(1.0)
                continue
            raise OpenAlexUnavailable("OpenAlex could not be reached.") from exc
        except OpenAlexError:
            raise
        except Exception as exc:
            raise OpenAlexUnavailable("OpenAlex could not be reached.") from exc
    if not isinstance(payload, dict):
        raise OpenAlexUnavailable("OpenAlex returned an unexpected response.")
    return payload


def reconstruct_abstract(inverted: dict | None) -> str:
    if not isinstance(inverted, dict) or not inverted:
        return ""
    slots: list[tuple[int, str]] = []
    for word, positions in inverted.items():
        if not isinstance(positions, list):
            continue
        for position in positions:
            if isinstance(position, int):
                slots.append((position, str(word)))
    slots.sort()
    return " ".join(word for _, word in slots)


def _is_preprint(work: dict) -> bool:
    if str(work.get("type") or "") == "preprint":
        return True
    location = work.get("primary_location") if isinstance(work.get("primary_location"), dict) else {}
    version = str(location.get("version") or "")
    source = location.get("source") if isinstance(location.get("source"), dict) else {}
    host = str(source.get("display_name") or "").casefold()
    return version == "submittedVersion" or any(name in host for name in ("arxiv", "medrxiv", "biorxiv", "ssrn"))


def normalize_work(payload: dict) -> dict | None:
    from modules.student.evidence_support import openalex_key

    key = openalex_key(str(payload.get("id") or ""))
    if key is None:
        return None
    location = payload.get("primary_location") if isinstance(payload.get("primary_location"), dict) else {}
    doi = str(payload.get("doi") or "").strip() or None
    year = payload.get("publication_year")
    return {
        "openalex_id": key,
        "title": str(payload.get("display_name") or "Untitled work").strip()[:500],
        "year": year if isinstance(year, int) else None,
        "doi": doi[:255] if doi else None,
        "landing_url": str(location.get("landing_page_url") or payload.get("id") or "")[:2000] or None,
        "is_preprint": _is_preprint(payload),
        "abstract": reconstruct_abstract(payload.get("abstract_inverted_index"))[:20000],
    }


def search_works(query: str, per_page: int = 8) -> list[dict]:
    payload = _get("/works", {
        "search": query[:300],
        "per-page": str(max(1, min(per_page, 10))),
        "filter": "type:article|preprint|review",
    })
    found: list[dict] = []
    for row in payload.get("results") or []:
        if not isinstance(row, dict):
            continue
        work = normalize_work(row)
        if work is None:
            continue
        if not os.getenv("OPENALEX_API_KEY"):
            time.sleep(0.15)
        confirmed = get_work(work["openalex_id"])
        if confirmed is None or confirmed["openalex_id"] != work["openalex_id"]:
            continue
        found.append(confirmed)
    return found


def get_work(openalex_id: str) -> dict | None:
    from modules.student.evidence_support import openalex_key

    key = openalex_key(openalex_id)
    if key is None:
        return None
    try:
        payload = _get(f"/works/{key}", {})
    except HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    work = normalize_work(payload)
    if work is None or work["openalex_id"] != key:
        return None
    return work
