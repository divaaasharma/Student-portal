#!/usr/bin/env bash
# Refresh student-portal/backend/modules/student from src/modules/student.
# Does NOT modify monorepo originals. One-way: monorepo → backend mirror.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SRC="$ROOT/src/modules/student"
DST="$ROOT/student-portal/backend/modules/student"

echo "Syncing $SRC → $DST"
rsync -a --delete \
  --exclude='__pycache__' \
  --exclude='*.pyc' \
  "$SRC/" "$DST/"

echo "Rewriting internal imports in the mirror only…"
find "$DST" -name '*.py' -print0 | while IFS= read -r -d '' f; do
  perl -i -pe 's/from src\.modules\.student/from modules.student/g; s/import src\.modules\.student/import modules.student/g' "$f"
done

echo "Done. Monorepo src/modules/student was not modified."
echo "Files: $(find "$DST" -name '*.py' | wc -l | tr -d ' ')"
