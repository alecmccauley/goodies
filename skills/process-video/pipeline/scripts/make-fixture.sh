#!/usr/bin/env bash
set -euo pipefail

case "${1:-30}" in
  30) rate=30; name=synthetic ;;
  30000/1001) rate=30000/1001; name=synthetic-ntsc ;;
  *) printf 'Usage: %s [30|30000/1001]\n' "$0" >&2; exit 2 ;;
esac

fixtures="$(cd -- "$(dirname -- "$0")/.." && pwd)/fixtures"
mkdir -p "$fixtures"
ffmpeg -v error -y \
  -f lavfi -i "testsrc2=size=1080x1920:rate=$rate:duration=3" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -af "apad=whole_dur=3" -c:v libx264 -preset ultrafast -threads 2 \
  -c:a pcm_s16le "$fixtures/$name.mov"
cat > "$fixtures/words.json" <<'JSON'
[
  {"word":"Behind","start":0.25,"end":0.7},
  {"word":"the","start":0.7,"end":1},
  {"word":"scenes","start":1,"end":1.55},
  {"word":"today","start":1.55,"end":2}
]
JSON
printf '%s\n' "$fixtures/$name.mov"
