#!/usr/bin/env bash
set -euo pipefail

app="$(cd -- "$(dirname -- "$0")/.." && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf -- "$dir"' EXIT
ffmpeg -v error -f lavfi -i 'color=white:size=1080x1920' -vf \
  "drawtext=text=test@example.com:fontsize=76:fontcolor=black:x=90:y=300" \
  -frames:v 1 -threads 1 -update 1 "$dir/frame.jpg"
cd "$dir"
printf '[{"frame":0,"path":"frame.jpg"}]\n' > frames.json
uv run --project "$app/ocr" --locked python "$app/ocr/scan.py" frames.json --results result.jsonl --progress progress.jsonl
uv run --project "$app/ocr" --locked python -c '
import json
rows = json.loads(open("result.jsonl").readline())["rows"]
assert any("test@example.com" in row["text"] and row["score"] >= 0.7 for row in rows)
print("PP-OCRv4 smoke passed")
'
