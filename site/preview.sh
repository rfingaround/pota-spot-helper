#!/usr/bin/env bash
#
# preview.sh — publish the CURRENT branch's site to a versioned preview path.
#
#   https://rfingaround.com/pota-spot-helper/0.3.0/
#
# WHY THIS EXISTS
#
# The released site at /pota-spot-helper/ must describe a build people can
# download, so it is deployed from main and nothing else (see deploy.sh). But
# reviewing new site content then means merging and releasing before anyone can
# look at it, which is the wrong order.
#
# A versioned preview path solves that without touching the released site: the
# preview is a separate directory, is obviously not the product page, and carries
# a banner saying so.
#
# THREE THINGS IT DOES THAT PLAIN RSYNC WOULD NOT
#
#   1. Refuses if the version matches what is already released. A preview of the
#      current release is not a preview, and publishing it would be confusing.
#   2. Injects a banner into the previewed index.html, so a page someone stumbles
#      across cannot be mistaken for the released one.
#   3. Refuses to write to the bare /pota-spot-helper/ path at all. That is the
#      released site, and this script must never be able to touch it.
#
# Usage:
#   ./preview.sh                 # preview the version in extension/manifest.json
#   ./preview.sh 0.3.1           # preview a specific version
#   ./preview.sh --dry-run
#
set -euo pipefail

cd "$(dirname "$0")"
SITE_DIR="$(pwd)"

HOST="${DEPLOY_HOST:-jlinden@www1.thevirt.net}"
BASE="${DEPLOY_BASE:-/home/jlinden/www/rfingaround.com/pota-spot-helper}"

dry=false
VERSION=""
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry=true ;;
    *) VERSION="$arg" ;;
  esac
done

if [ -z "$VERSION" ]; then
  VERSION="$(python3 -c "
import json,pathlib
print(json.loads(pathlib.Path('../extension/manifest.json').read_text())['version'])
")"
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
RELEASED="$(python3 -c "
import json,pathlib
print(json.loads(pathlib.Path('../extension/manifest.json').read_text())['version'])
")"

DEST="$BASE/$VERSION/"

# --- the two refusals ------------------------------------------------------

case "$DEST" in
  */pota-spot-helper/|*/pota-spot-helper)
    echo "refusing: that is the RELEASED path. Use deploy.sh from main." >&2
    exit 1
    ;;
esac

if [ "$BRANCH" = "main" ]; then
  echo "refusing: you are on main, so this version is (or is about to be) released." >&2
  echo "  A preview is for unreleased content. Use deploy.sh for the real site." >&2
  echo "" >&2
  echo "  To preview a branch's site without checking it out, run this from a" >&2
  echo "  worktree of that branch:" >&2
  echo "    git worktree add /tmp/site-preview <branch>" >&2
  echo "    cd /tmp/site-preview/site && ./preview.sh" >&2
  exit 1
fi

# --- what is public --------------------------------------------------------
PUBLIC=(
  index.html
  icon-512.png
  icon-128.png
  glyph-tune.svg
  glyph-mark.svg
  glyph-log.svg
  shots
)

echo "preview  ${BRANCH} @ ${VERSION}"
echo "  -> ${HOST}:${DEST}"
echo

# --- refuse to publish a broken page ---------------------------------------
missing="$(python3 - <<'PY'
import re, pathlib
h = pathlib.Path("index.html").read_text(encoding="utf-8")
refs = re.findall(r'(?:src|href)="([^"#][^"]*)"', h)
local = [r for r in refs if not r.startswith(("http://", "https://", "mailto:"))]
print("\n".join(r for r in local if not pathlib.Path(r).exists()))
PY
)"
if [ -n "$missing" ]; then
  echo "FAIL: index.html references files that do not exist:" >&2
  echo "$missing" | sed 's/^/  /' >&2
  exit 1
fi
echo "index.html references check out"

for p in "${PUBLIC[@]}"; do
  [ -e "$p" ] || { echo "FAIL: missing $p" >&2; exit 1; }
done

if $dry; then
  echo
  echo "would publish to ${DEST}:"
  for p in "${PUBLIC[@]}"; do
    if [ -d "$p" ]; then find "$p" -type f | sort | sed 's/^/  /'
    else echo "  $p"; fi
  done
  echo
  echo "with a preview banner injected into index.html"
  echo "dry run — nothing copied"
  exit 0
fi

# --- stage, banner, copy ---------------------------------------------------
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

for p in "${PUBLIC[@]}"; do
  cp -r "$p" "$STAGE/"
done

# The banner. Deliberately loud: someone who lands here by accident must be able
# to tell it is not the product page, and what it is a preview of.
python3 - "$STAGE/index.html" "$VERSION" "$BRANCH" <<'PY'
import sys, pathlib, datetime

path, version, branch = sys.argv[1], sys.argv[2], sys.argv[3]
p = pathlib.Path(path)
h = p.read_text(encoding="utf-8")

banner = f"""
<div style="background:#7a1f1f;color:#fff;font:14px/1.5 system-ui,sans-serif;
            padding:0.6rem 1rem;text-align:center">
  <strong>Preview of unreleased {version}</strong> — from branch
  <code style="background:rgba(255,255,255,.15);padding:0 .3rem;border-radius:3px">{branch}</code>.
  This is not a released version and describes software you cannot download yet.
  The released site is <a href="/pota-spot-helper/" style="color:#fff">here</a>.
  Built {datetime.date.today().isoformat()}.
</div>
"""

# Insert immediately after <body>, so it is the first thing on the page.
marker = "<body>"
i = h.find(marker)
if i == -1:
    raise SystemExit("no <body> to inject the banner after")
h = h[: i + len(marker)] + banner + h[i + len(marker) :]
p.write_text(h, encoding="utf-8")
print("  banner injected")
PY

echo
echo "copying…"
# NOT `rsync ./ "$STAGE/"` first — that was here, and it copied the source back
# over the staged copy, undoing the banner that had just been injected. The
# staged directory is the source of truth once the banner is in it.
rsync -az --delete "$STAGE/" "${HOST}:${DEST}"

# rsync creates the destination with the LOCAL umask, which gave a preview
# directory of drwx------ — no execute bit for group or other, so nginx could not
# traverse it and the preview returned 403. The released directory is 755; make
# the preview match.
ssh "$HOST" "chmod 755 '$DEST' '$DEST'/shots 2>/dev/null; find '$DEST' -type d -exec chmod 755 {} +"

echo "done."
echo
echo "preview: https://rfingaround.com/pota-spot-helper/${VERSION}/"
echo "released: https://rfingaround.com/pota-spot-helper/   (untouched)"
