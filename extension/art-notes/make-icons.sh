#!/usr/bin/env bash
#
# make-icons.sh — regenerate the app icon set from the vector master.
#
# The master is 817x792 — about 3% wider than tall — and Chrome extension icons
# must be square. Stretching would make the rounded corners elliptical and the
# robot subtly fat, so this scales UNIFORMLY and centre-crops the 3% overflow.
# Nothing is distorted.
#
# Chrome does the rasterising because it is the one SVG renderer guaranteed to be
# present and it honours the gradients and the Gaussian-blur filter in the master.
#
# Usage:
#   ./make-icons.sh            # writes into ../icons/
#
set -euo pipefail

cd "$(dirname "$0")"

MASTER="robot-master.svg"
OUT="../icons"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

[ -f "$MASTER" ] || { echo "FAIL: $MASTER not found"; exit 1; }
[ -d "$OUT" ] || { echo "FAIL: $OUT not found"; exit 1; }

# Render big. 1634x1584 is 2x the master's native size — room for the crop and
# for a good downsample.
BIG_W=1634
BIG_H=1584

cat > "$TMP/render.html" <<HTML
<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:transparent}
img{display:block;width:${BIG_W}px;height:${BIG_H}px}
</style></head><body><img src="$(pwd)/${MASTER}"></body></html>
HTML

echo "rendering ${MASTER} at ${BIG_W}x${BIG_H}…"
google-chrome --headless --disable-gpu --no-sandbox --allow-file-access-from-files \
  --default-background-color=00000000 \
  --screenshot="$TMP/big.png" --window-size="${BIG_W},${BIG_H}" \
  --force-device-scale-factor=1 "file://$TMP/render.html" >/dev/null 2>&1

[ -f "$TMP/big.png" ] || { echo "FAIL: chrome produced no screenshot"; exit 1; }

# square: uniform scale then centre-crop (the 3% overflow)
magick "$TMP/big.png" -gravity center -crop "${BIG_H}x${BIG_H}+0+0" +repage "$TMP/square.png"

for s in 16 20 32 48 128 512; do
  name="icon-${s}.png"
  [ "$s" = "512" ] && name="icon-master-512.png"
  magick "$TMP/square.png" -resize "${s}x${s}" -filter Lanczos "$OUT/$name"
  printf "  %-20s %s\n" "$name" "$(identify -format '%wx%h  %[channels]  %b' "$OUT/$name")"
done

echo
echo "done. note: the 16px is the weakest of the set — see ICONS.md."
