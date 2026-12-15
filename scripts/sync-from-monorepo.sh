#!/usr/bin/env bash
# Refresh student-portal/frontend copies from dkai-react-frontend.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$ROOT/dkai-react-frontend"
FE="$ROOT/student-portal/frontend"

echo "Syncing StudentPortal pages…"
rsync -a --delete \
  --exclude='*.test.ts' \
  --exclude='*.test.tsx' \
  "$SRC/src/pages/StudentPortal/" "$FE/src/pages/StudentPortal/"

echo "Syncing API clients…"
cp "$SRC/src/api/student.ts" "$FE/src/api/"
cp "$SRC/src/api/communityModeration.ts" "$FE/src/api/"
cp "$SRC/src/api/authStorage.ts" "$FE/src/api/"
cp "$SRC/src/contexts/ThemeContext.tsx" "$FE/src/contexts/"
cp "$SRC/src/index.css" "$FE/src/"

echo "Syncing anatomy models…"
mkdir -p "$FE/public/models/anatomy"
rsync -a "$SRC/public/models/anatomy/" "$FE/public/models/anatomy/"

echo "Done. Standalone glue (App, Login, Auth, client) was left untouched."
