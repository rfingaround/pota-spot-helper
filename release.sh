#!/usr/bin/env bash
#
# release.sh — package the artifacts for a release.
#
# Produces, in dist/:
#   pota-spot-helper-<version>.zip          the extension, ready to unzip and load
#   pota-bridge-<os>-<arch>[.exe]           the bridge, one static binary per platform
#   SHA256SUMS                              checksums for all of the above
#
# Nothing here publishes anything — it builds and packages. Attaching the files to
# a release is a separate, deliberate step (see RELEASING.md).
#
# Usage:
#   ./release.sh              # version comes from extension/manifest.json
#   VERSION=0.3.0 ./release.sh
#
set -euo pipefail

cd "$(dirname "$0")"

VERSION="${VERSION:-$(python3 -c "import json;print(json.load(open('extension/manifest.json'))['version'])")}"
DIST="$(pwd)/dist"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

rm -rf "$DIST"
mkdir -p "$DIST"

echo "packaging POTA Spot Helper ${VERSION}"
echo

# ---------------------------------------------------------------------------
# The extension
# ---------------------------------------------------------------------------
# manifest.json must be at the ZIP ROOT — a nested folder will not load.
# art-notes/ and the icon briefs are development material, not part of the
# shipped extension, so they are excluded.
echo "extension…"
(
  cd extension
  zip -qr "$DIST/pota-spot-helper-${VERSION}.zip" . \
    -x "art-notes/*" -x "ICON-BRIEF.md"
)
unzip -l "$DIST/pota-spot-helper-${VERSION}.zip" | grep -q "^ *[0-9]* .*manifest.json$" \
  || { echo "FAIL: manifest.json is not at the zip root"; exit 1; }
printf "  %-42s %s\n" "pota-spot-helper-${VERSION}.zip" "$(du -h "$DIST/pota-spot-helper-${VERSION}.zip" | cut -f1)"

# ---------------------------------------------------------------------------
# The startup installers
# ---------------------------------------------------------------------------
# Separate from the extension zip on purpose: these belong with the BRIDGE, not
# the extension, and someone installing only the extension should not have to
# download them.
echo "service installers…"
(
  cd service
  zip -qr "$DIST/pota-bridge-service-${VERSION}.zip" .
)
printf "  %-42s %s\n" "pota-bridge-service-${VERSION}.zip" "$(du -h "$DIST/pota-bridge-service-${VERSION}.zip" | cut -f1)"

# ---------------------------------------------------------------------------
# The bridge
# ---------------------------------------------------------------------------
echo "bridge…"
( cd bridge/go && ./build.sh >/dev/null )
for f in bridge/go/dist/*; do
  [ -f "$f" ] || continue
  cp "$f" "$DIST/"
  printf "  %-42s %s\n" "$(basename "$f")" "$(du -h "$f" | cut -f1)"
done

# ---------------------------------------------------------------------------
# Checksums
# ---------------------------------------------------------------------------
echo "checksums…"
(
  cd "$DIST"
  # portable across GNU and BSD: sha256sum on Linux, shasum on macOS
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum ./*.zip ./pota-bridge-* > SHA256SUMS
  else
    shasum -a 256 ./*.zip ./pota-bridge-* > SHA256SUMS
  fi
)
printf "  %-42s %s\n" "SHA256SUMS" "$(wc -l < "$DIST/SHA256SUMS") entries"

echo
echo "artifacts in dist/ — nothing published."
echo
echo "next: see RELEASING.md"
