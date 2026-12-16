#!/usr/bin/env python3
"""Export monorepo anatomy serializers into frontend/anatomyCatalog.json for Render Node API.

Run from the DKai_Helath_Platform repo root (with venv activated):

  python /path/to/Student-portal/scripts/export-anatomy-catalog.py \\
    --out /path/to/Student-portal/frontend/anatomyCatalog.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "frontend" / "anatomyCatalog.json",
    )
    args = parser.parse_args()

    try:
        from src.modules.student.anatomy_service import get_region, get_system, list_regions, list_systems
    except ImportError:
        print("Run from the DKai_Helath_Platform root with PYTHONPATH set / venv active.", file=sys.stderr)
        return 1

    systems = list_systems()["systems"]
    regions = list_regions()["regions"]
    systems_detail = {s["id"]: get_system(s["id"]) for s in systems}
    regions_detail = {r["id"]: get_region(r["id"]) for r in regions}
    structures = {}
    for system_id, detail in systems_detail.items():
        for structure in detail["structures"]:
            structures[structure["id"]] = {**structure, "system_id": system_id}

    payload = {
        "systems": systems,
        "regions": regions,
        "systems_detail": systems_detail,
        "regions_detail": regions_detail,
        "structures": structures,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {args.out} ({args.out.stat().st_size} bytes, {len(structures)} structures)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
