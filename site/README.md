# The website

Static page for `https://rfingaround.com/pota-spot-helper/`. No build step, no
dependencies — one HTML file and four images.

```
site/
  index.html        the whole page (inline CSS, no framework)
  icon-512.png      header mark + og:image
  icon-128.png      favicon / apple-touch-icon
  glyph-tune.svg    the button glyphs, shown in the live demo table
  glyph-mark.svg
```

## Deploying

Live at <https://rfingaround.com/pota-spot-helper/>.

```sh
./deploy.sh              # publish
./deploy.sh --dry-run    # show what would go, copy nothing
```

Host `www1.thevirt.net`, as `jlinden`, path
`/home/jlinden/www/rfingaround.com/pota-spot-helper/`.

### site/ is the whole thing; only part of it is public

**`site/` holds the page, its assets, AND the notes about it. Only some of that is
meant to be on the web.** `deploy.sh` copies the public set and nothing else, so
"what gets published" is a decision recorded in the repo rather than whatever
happened to be in the directory at copy time.

| Published | Repo-only |
|---|---|
| `index.html` | `README.md` — deploy notes, screenshot instructions |
| `icon-512.png`, `icon-128.png` | `deploy.sh` itself |
| `glyph-tune.svg`, `glyph-mark.svg` | anything else added later |
| `shots/` | |

To publish something new, add it to the `PUBLIC` array in `deploy.sh` — it will
not go up otherwise. That is the point: an accidental `scp -r site/*` is how
internal notes end up on a public web server, which is exactly what happened the
first time this was deployed.

`deploy.sh` also **refuses to deploy a broken page**: every local `src`/`href` in
`index.html` must resolve, or it exits before copying anything.

### The domain root is not ours

The root redirects to Instagram, deliberately — `index.php` →
`https://www.instagram.com/rfingaround/`. Unrelated to this page; leave it alone.

## Screenshots

`shots/` holds real captures, not mockups. They were taken on **elf** with
Chromium and the extension actually loaded, against live pota.app:

```sh
# Chromium, not Google Chrome — Chrome refuses --load-extension
chromium-browser --headless=new --disable-gpu --no-sandbox \
  --load-extension=~/pota-spot-helper/extension \
  --disable-extensions-except=~/pota-spot-helper/extension \
  --user-data-dir=/tmp/shots/s1 \
  --virtual-time-budget=25000 --window-size=1600,1000 \
  --screenshot=01-spots-page.png "https://pota.app/#/"
```

Two things that matter for reproducing them:

- **Google Chrome will not load an unpacked extension** — `--load-extension is
  not allowed in Google Chrome, ignoring`. Use `chromium` (Fedora package) or
  Chrome for Testing. This cost a wasted capture where the buttons were absent.
- **`--virtual-time-budget=25000`** — the spots list is fetched after load, and
  a shorter budget captures an empty table.

`03-buttons-detail.png` is a crop of `01-spots-page.png`, not a separate shot.

## Keeping it in step

Three things on this page duplicate what is in the extension, and they will drift
if they are not watched:

| Here | Also in |
|---|---|
| The two dry-run explanation | `extension/options.html`, `README.md` |
| The privacy statement | `extension/options.html` |
| The FAQ answers | `README.md` — "Four things that will bite you" |
| The mode/read-back explanation | `bridge/README.md` |

**One difference is deliberate:** this page says the binaries are unsigned and
walks through the first-run steps. The README says the same but in less detail.
If signing is ever bought, both need changing.

The demo table's markup is a hand-written approximation of a spot row, not the
real thing. If pota.app's layout changes enough to matter, the demo will look
wrong before the extension breaks — that is a useful signal, not a problem.

## What this page is not

It is not the source of truth. The extension's About section and the README are
the documentation; this is the front door, and it should stay short enough that
someone actually reads it.
