#!/usr/bin/env bash
#
# deploy.sh — publish the PUBLIC part of site/ to the web host.
#
# site/ is the whole thing: the page, its assets, AND the notes about it. Only
# some of that is meant to be public. This script copies the public part and
# nothing else, so "what gets published" is a decision in the repo rather than
# whatever happened to be in the directory at copy time.
#
# Anything NOT listed in PUBLIC is repo-only — internal notes, deploy details,
# design rationale. Those belong in git, not on the web.
#
# Usage:
#   ./deploy.sh              # deploy to the default host
#   ./deploy.sh --dry-run    # show what would be copied, copy nothing
#
set -euo pipefail

cd "$(dirname "$0")"

# ---------------------------------------------------------------------------
# Refuse to deploy from anything but main.
#
# The live site describes what people can download. Deploying from a feature
# branch means the page advertises a button that no downloadable build has —
# which happened once. A note in the README did not prevent it; a hard stop will.
#
# To publish the RELEASED content while working on a branch:
#   git worktree add /tmp/site-main main
#   cd /tmp/site-main/site && ./deploy.sh
# ---------------------------------------------------------------------------
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
if [ "$BRANCH" != "main" ] && [ "${ALLOW_NON_MAIN:-0}" != "1" ]; then
  echo "refusing to deploy: on branch '$BRANCH', not 'main'." >&2
  echo >&2
  echo "  The site must match a PUBLISHED release. Deploy from main:" >&2
  echo "    git worktree add /tmp/site-main main" >&2
  echo "    cd /tmp/site-main/site && ./deploy.sh" >&2
  echo >&2
  echo "  Deliberate override (unreleased content, a hotfix):" >&2
  echo "    ALLOW_NON_MAIN=1 ./deploy.sh" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# The public set. ONLY these paths are published.
# ---------------------------------------------------------------------------
PUBLIC=(
  index.html
  icon-512.png
  icon-128.png
  glyph-tune.svg
  glyph-mark.svg
  glyph-log.svg
  shots
)

# Repo-only, listed so it is obvious they are deliberate omissions rather than
# oversights. Not copied.
#   README.md      deployment notes and screenshot instructions
#   *.md           anything else explanatory

HOST="${DEPLOY_HOST:-jlinden@www1.thevirt.net}"
DEST="${DEPLOY_DEST:-/home/jlinden/www/rfingaround.com/pota-spot-helper/}"

dry=false
[ "${1:-}" = "--dry-run" ] && dry=true

echo "site -> ${HOST}:${DEST}"
echo

# --- refuse to deploy a broken page ---------------------------------------
for f in index.html; do
  [ -f "$f" ] || { echo "FAIL: $f is missing"; exit 1; }
done

# Every local reference in index.html must exist, or the page deploys broken.
missing="$(python3 - <<'PY'
import re, pathlib
h = pathlib.Path("index.html").read_text(encoding="utf-8")
refs = re.findall(r'(?:src|href)="([^"#][^"]*)"', h)
local = [r for r in refs if not r.startswith(("http://", "https://", "mailto:"))]
print("\n".join(r for r in local if not pathlib.Path(r).exists()))
PY
)"
if [ -n "$missing" ]; then
  echo "FAIL: index.html references files that do not exist:"
  echo "$missing" | sed 's/^/  /'
  exit 1
fi
echo "index.html references check out"

# --- what will go ----------------------------------------------------------
echo
echo "to publish:"
for p in "${PUBLIC[@]}"; do
  if [ -d "$p" ]; then
    find "$p" -type f | sort | sed 's/^/  /'
  elif [ -f "$p" ]; then
    echo "  $p"
  else
    echo "  MISSING: $p"
    exit 1
  fi
done

echo
echo "repo-only (NOT published):"
git ls-files . 2>/dev/null | grep -vE "^($(IFS='|'; echo "${PUBLIC[*]}"))" | sed 's/^/  /' || true

if $dry; then
  echo
  echo "dry run — nothing copied"
  exit 0
fi

# --- copy ------------------------------------------------------------------
echo
echo "copying…"
rsync -az --delete-excluded \
  --include="/" \
  $(for p in "${PUBLIC[@]}"; do printf -- '--include=/%s ' "$p"; printf -- '--include=/%s/** ' "$p"; done) \
  --exclude="*" \
  ./ "${HOST}:${DEST}"

echo "done."
echo
echo "verify:"
echo "  curl -sS -o /dev/null -w '%{http_code}\\n' https://rfingaround.com/pota-spot-helper/"
