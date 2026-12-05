#!/usr/bin/env bash
#
# build.sh — cross-compile the bridge for Linux, macOS and Windows.
#
# One static binary per target, no runtime, no dependencies. Go's stdlib only,
# so this needs nothing but a Go toolchain — any one platform can produce all of
# the others.
#
# Usage:
#   ./build.sh              # all targets, into dist/
#   ./build.sh linux        # just one GOOS
#
set -euo pipefail

cd "$(dirname "$0")"
out="$(pwd)/dist"
mkdir -p "$out"

version="${VERSION:-1.0}"
ldflags="-s -w -X main.buildVersion=${version}"

# os/arch pairs. arm64 on darwin is Apple Silicon; amd64 still ships for Intel
# Macs and for Windows on x86.
targets=(
  "linux   amd64"
  "linux   arm64"
  "darwin  amd64"
  "darwin  arm64"
  "windows amd64"
)

filter="${1:-}"

echo "building pota-bridge ${version} -> ${out}"
for t in "${targets[@]}"; do
  # shellcheck disable=SC2086
  set -- $t
  os="$1"; arch="$2"
  if [ -n "$filter" ] && [ "$filter" != "$os" ]; then continue; fi

  name="pota-bridge-${os}-${arch}"
  [ "$os" = "windows" ] && name="${name}.exe"

  GOOS="$os" GOARCH="$arch" CGO_ENABLED=0 \
    go build -trimpath -ldflags "$ldflags" -o "${out}/${name}" .

  printf "  %-8s %-6s %s\n" "$os" "$arch" "$(du -h "${out}/${name}" | cut -f1)"
done

echo
echo "note: unsigned. macOS needs Privacy & Security -> Open Anyway on first run;"
echo "      Windows needs SmartScreen -> More info -> Run anyway."
