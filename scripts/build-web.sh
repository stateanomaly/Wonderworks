#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEBAPP_DIR="$ROOT_DIR/webapp"
DIST_DIR="$ROOT_DIR/dist"
CONTENT_DIRS=(
  "$ROOT_DIR/csb_msmd001"
  "$ROOT_DIR/csb_carmsmd"
)

rm -rf "$DIST_DIR"
python3 "$ROOT_DIR/scripts/gen_lessons.py"

mkdir -p "$DIST_DIR"
cp -R "$WEBAPP_DIR/." "$DIST_DIR/"

for content_dir in "${CONTENT_DIRS[@]}"; do
  content_name="$(basename "$content_dir")"
  mkdir -p "$DIST_DIR/content/$content_name"
  for level_dir in "$content_dir"/*; do
    [[ -d "$level_dir" ]] || continue
    level_name="$(basename "$level_dir")"
    mkdir -p "$DIST_DIR/content/$content_name/$level_name"
    find "$level_dir" -maxdepth 1 -type f \( -name '*.png' -o -name '*.mp3' -o -name '*.wav' \) \
      -exec cp {} "$DIST_DIR/content/$content_name/$level_name/" \;
  done
done

mkdir -p "$DIST_DIR/content/csb_carmsmd/curated"
cp "$ROOT_DIR"/quests/low-poly-car/say*.mp3 "$DIST_DIR/content/csb_carmsmd/curated/"

echo "Built $DIST_DIR"
