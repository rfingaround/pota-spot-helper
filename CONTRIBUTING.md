# Contributing

Small project. Two rules matter more than process.

## Before you report a bug

The extension has a **debug log** (popup → *Show debug log*) and a
**Copy report to clipboard** button that gathers the environment and the last 20
log lines. Copy that, fill in what happened, and paste it into the issue.

It contains spot data — callsigns, park references, frequencies. **Callsigns are
masked by default**; leave that on unless you have a reason not to.

## Two dry runs

There are two, and they are independent. **Either one on means nothing moves.**

| Dry run | Where |
|---|---|
| Extension | Settings, or the popup checkbox |
| Bridge | the `--dry-run` flag on `pota-bridge.py` |

The popup shows both. If a click does nothing, check these first — it is the most
common confusion.

## Working on it

There is no build step. The extension is loaded unpacked and the bridge is a
single stdlib-only Python file.

```sh
# bridge
./bridge/pota-bridge.py --dry-run

# extension: chrome://extensions -> Developer mode -> Load unpacked -> extension/
```

Reload the extension at `chrome://extensions` after changing any `.js` file — a
content script change does not take effect otherwise.

## The pota.app DOM contract

The extension reads and writes pota.app's page through a **versioned API the site
publishes deliberately**: `<html ext-hooks="1">`, spot attributes (`ext-actv`,
`ext-freq`, …) and empty placeholder elements (`ext-slot="…"`).

**It is a contract, not a coincidence.** If it changes, the extension should say
so rather than fail quietly — there is a `HOOKS_VERSION` constant for that. Read
`extension/art-notes/` and the topic notes before changing selectors.

Two things that will bite you:

- The hooks are on **three element types**: table `<tr>`, list `<tr>`, and card
  view is a `<div class="v-col">`. Select `[ext-spot]`, never `tr[ext-spot]`.
- **`RPRT 0` from rigctld is not proof a mode changed.** An unrecognised mode
  token returns success and the rig silently stays put. The bridge reads back and
  compares for this reason — do not "simplify" that away.

## Scope

The extension works on the **spots page only**. Not the park page, not
`/#/activations`, not the map.

## Not affiliated

POTA Spot Helper is not affiliated with or endorsed by Parks on the Air, Inc.
Please do not add their name, logo or marks to this project, and keep the
disclaimer intact wherever it appears.
