#!/usr/bin/env bash
#
# release.sh — package the artifacts for a release.
#
# ONE DOWNLOAD PER PLATFORM. That is the point of this script. A user picks their
# platform, downloads one file, unzips it, and has everything: the bridge, the
# startup installer for their platform, the extension, and the notes.
#
# Produces, in dist/:
#
#   pota-spot-helper-<version>-linux-x86_64.tar.gz
#   pota-spot-helper-<version>-linux-aarch64.tar.gz
#   pota-spot-helper-<version>-macos-apple-silicon.tar.gz
#   pota-spot-helper-<version>-macos-intel.tar.gz
#   pota-spot-helper-<version>-windows-x86_64.zip
#   SHA256SUMS
#
# The extension zip is inside every platform archive. It is the same file in all
# of them, and yes that is a few hundred KB duplicated five times — which is
# cheaper than the alternative, where someone downloads the bridge, runs it, and
# then has to work out that there is a second download they also need.
#
# Nothing here publishes anything — it builds and packages. Attaching the files
# to a release is a separate, deliberate step (see RELEASING.md).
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
# Fail early and loudly if a source file is missing. The previous version of this
# script used `|| true` on one copy, which meant a mistyped filename silently
# produced an archive with no notes in it — the kind of thing nobody notices until
# a user asks where the instructions are.
for f in extension/manifest.json RELEASE-NOTES.md RELEASING.md; do
  [ -f "$f" ] || { echo "FAIL: $f is missing"; exit 1; }
done

# ---------------------------------------------------------------------------
# 1. Build everything first
# ---------------------------------------------------------------------------
echo "building…"
( cd bridge/go && ./build.sh >/dev/null )
echo "  bridge binaries: $(ls bridge/go/dist | wc -l)"

# The extension zip, built once and copied into every platform archive.
# manifest.json must be at the ZIP ROOT or Load unpacked will not find it.
EXT_ZIP="$STAGE/pota-spot-helper-${VERSION}.zip"
(
  cd extension
  zip -qr "$EXT_ZIP" . -x "art-notes/*" -x "ICON-BRIEF.md"
)
unzip -l "$EXT_ZIP" | grep -q "^ *[0-9]* .*manifest.json$" \
  || { echo "FAIL: manifest.json is not at the zip root"; exit 1; }
echo "  extension zip: $(du -h "$EXT_ZIP" | cut -f1)"

# ---------------------------------------------------------------------------
# 2. One archive per platform
# ---------------------------------------------------------------------------
# Each archive unpacks to a single top-level folder, so unzipping does not
# scatter files into whatever directory the user happened to be in.

# pack <archive-name> <bridge-binary> <service-file...>
pack() {
  local archive="$1"; shift
  local bridge="$1"; shift
  local dir="pota-spot-helper-${VERSION}"

  local root="$STAGE/$dir"
  rm -rf "$root"
  mkdir -p "$root"

  cp "bridge/go/dist/$bridge" "$root/"
  chmod 755 "$root/$bridge"

  # the startup installer for THIS platform only
  for f in "$@"; do cp "service/$f" "$root/"; done

  cp "$EXT_ZIP" "$root/"
  cp RELEASE-NOTES.md "$root/README-FIRST.txt"

  ( cd "$STAGE" && tar czf "$DIST/$archive" "$dir" )
  rm -rf "$root"
  printf "  %-52s %s\n" "$archive" "$(du -h "$DIST/$archive" | cut -f1)"
}

echo
echo "platform archives…"
pack "pota-spot-helper-${VERSION}-linux-x86_64.tar.gz" \
     "pota-bridge-linux-amd64" \
     "pota-bridge.service" "install-service.sh" "README.md"
pack "pota-spot-helper-${VERSION}-linux-aarch64.tar.gz" \
     "pota-bridge-linux-arm64" \
     "pota-bridge.service" "install-service.sh" "README.md"
pack "pota-spot-helper-${VERSION}-macos-apple-silicon.tar.gz" \
     "pota-bridge-darwin-arm64" \
     "com.rfingaround.pota-bridge.plist" "README.md"
pack "pota-spot-helper-${VERSION}-macos-intel.tar.gz" \
     "pota-bridge-darwin-amd64" \
     "com.rfingaround.pota-bridge.plist" "README.md"

# Windows gets a .zip: Explorer opens those natively, and a .tar.gz on Windows
# is an extra obstacle for no gain.
echo "  (windows…)"
WIN_DIR="pota-spot-helper-${VERSION}"
WIN_ROOT="$STAGE/$WIN_DIR"
mkdir -p "$WIN_ROOT"
cp bridge/go/dist/pota-bridge-windows-amd64.exe "$WIN_ROOT/"
cp service/install-service.bat service/uninstall-service.bat service/README.md "$WIN_ROOT/"
cp "$EXT_ZIP" "$WIN_ROOT/"
cp RELEASE-NOTES.md "$WIN_ROOT/README-FIRST.txt"
( cd "$STAGE" && zip -qr "$DIST/pota-spot-helper-${VERSION}-windows-x86_64.zip" "$WIN_DIR" )
printf "  %-52s %s\n" "pota-spot-helper-${VERSION}-windows-x86_64.zip" \
  "$(du -h "$DIST/pota-spot-helper-${VERSION}-windows-x86_64.zip" | cut -f1)"

# ---------------------------------------------------------------------------
# 3. Checksums
# ---------------------------------------------------------------------------
echo
echo "checksums…"
(
  cd "$DIST"
  # portable across GNU and BSD: sha256sum on Linux, shasum on macOS
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum ./*.tar.gz ./*.zip > SHA256SUMS
  else
    shasum -a 256 ./*.tar.gz ./*.zip > SHA256SUMS
  fi
)
printf "  %-52s %s\n" "SHA256SUMS" "$(wc -l < "$DIST/SHA256SUMS") entries"

echo
echo "artifacts in dist/ — nothing published."
echo "next: see RELEASING.md"
