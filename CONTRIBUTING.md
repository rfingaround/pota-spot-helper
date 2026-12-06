# Contributing

Small project. A few rules matter more than process.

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
| Bridge | the `-dry-run` flag on the bridge |

The popup shows both. If a click does nothing, check these first — it is the most
common confusion by a wide margin.

## Working on it

There is no build step for the extension. The bridge is a single Go program with
no dependencies; a Python implementation of the same API is kept alongside it as a
reference.

```sh
# the bridge
cd bridge/go && ./build.sh          # all platforms into dist/
go run . -dry-run                   # or just run it

# the extension
# chrome://extensions -> Developer mode -> Load unpacked -> extension/
```

**Use the Go bridge.** `bridge/pota-bridge.py` is the reference implementation —
same endpoints, same JSON, same behaviour. It is kept because it was verified
line by line against a real rig first and is easier to read when working out what
the Go version is supposed to do. **If the two ever disagree, Python is what the
behaviour was derived from** — but the Go one is what ships.

Reload the extension at `chrome://extensions` after changing any `.js` file — a
content script change does not take effect otherwise, and the symptom looks like
your fix did nothing.

### House style

Everything the extension adds to pota.app's page is prefixed **`psh-`** — classes,
state modifiers, the row marker (`data-psh`) and the CSS custom property
(`--psh-accent`). Short, and it cannot collide with the site's own classes.

## The pota.app DOM contract

The extension reads and writes pota.app's page through a **versioned API the site
publishes deliberately**: `<html ext-hooks="1">`, spot attributes (`ext-actv`,
`ext-freq`, …) and empty placeholder elements (`ext-slot="…"`).

**It is a contract, not a coincidence.** If it changes, the extension should say
so rather than fail quietly — there is a `HOOKS_VERSION` constant for that.

Two things that will bite you:

- The hooks are on **three element types**: table `<tr>`, list `<tr>`, and card
  view is a `<div class="v-col">`. Select `[ext-spot]`, never `tr[ext-spot]`.
  Getting this wrong looks like "the extension does nothing in card view".
- **The site's classes are not ours to use**, and ours are not theirs. `psh-`
  exists so the two cannot be confused.

### Two more that are not about the DOM

- **A content script cannot fetch the bridge.** pota.app is HTTPS and the bridge
  is HTTP, so a `fetch()` from a content script is blocked as **mixed content**.
  Everything — `/tune`, `/log`, `/health` — goes through the service worker,
  which has the extension's origin and `host_permissions`. Getting this wrong is
  quiet: the request fails and the feature looks like it was never built.
- **`trace` and `log` are different messages.** `trace` is a debug log line;
  `log` is a QSO to record. They were briefly the same name, and a QSO message
  was swallowed as a debug line — which presented as "no reply from the
  extension" and cost an hour.

## Adding a logger

`bridge/go/loggers.go` has a `logAdapter` interface and a registry. Implement
`Name`, `Describe`, `DefaultAddr` and `Send`, register it in `init()`, and it
appears in `-log-target` and on `/health`. Nothing else changes.

**Loggers disagree about mode vocabulary.** N1MM's canonical phone mode is `SSB`;
ADIF 3.x deprecated `SSB` in favour of `USB`/`LSB`. So the same QSO goes out as
`SSB` to N1MM and `LSB` to Log4OM — an adapter usually needs its own mapping
rather than sharing `adifMode`. Collapsing them logs the wrong mode, silently.

**And the field the logger needs may not be in the DOM.** The POTA park *name*
is not an `ext-*` attribute; it exists only as link text. If you need a field,
check whether the site actually exposes it before assuming the contract covers it.

**Some loggers need a flow, not a record.** N3FJP's API drives AC Log's user
interface: set the call, `CALLTAB`, fill the fields, `ENTER`. A single "here is a
QSO" message does nothing. See `aclog.go`.

## Rig control is a choice, not a hard-wired path

`-rig-control rigctld` (default) or `aclog`. The AC Log path sets the frequency
and **nothing else** — no mode, and no read-back verification, because ACLog would
report its own rig interface's view rather than the rig's. See `aclog.go` and the
README for what that costs. If you add a third path, report its limits on
`/health` the same way rather than letting them be discovered.

## Go's regexp has no backreferences

RE2, not PCRE. `</\1>` is a **compile error at startup**, not a pattern that
fails to match — which at least fails loudly. Match the tag name on both sides and
compare, as `aclogField` does.

## The bridge: three things not to "simplify"

These look redundant and are not. Each was found the hard way, against a real rig.

1. **A fresh TCP connection per request.** `rigctld` latches power state *per
   connection*, so a connection opened while the radio was off keeps returning
   `RPRT -20` after it is switched on. Pooling would poison every later request.

2. **Read-back after every tune.** `RPRT 0` does **not** mean the mode changed —
   an unrecognised mode token returns success and the rig silently stays put. The
   bridge reads frequency and mode back and compares, so a mismatch is reported
   as `asked NOPE, rig reports LSB` rather than as success.

3. **The capability check before sending.** The bridge asks the rig which modes
   it supports (`M ?`) and refuses an unsupported one *before* transmitting,
   where the cause is knowable, rather than reporting a read-back mismatch
   afterwards where only the symptom is.

## Scope

The extension works on the **spots page only**. Not the park page, not
`/#/activations`, not the map.

## The site is deployed from main, never from a feature branch

The live site describes what people can download. **Do not deploy site content for
an unreleased feature** — a visitor would read about a button their build does not
have.

So: work on the branch, leave `site/` edits there, and deploy only after the branch
is merged and a release is cut. To deploy the released version from a branch:

```sh
git worktree add /tmp/site-main main
cd /tmp/site-main/site && ./deploy.sh
git worktree remove /tmp/site-main
```

If unreleased assets have already been copied up, **delete them from the server**
— redeploying a page that does not link them is not the same as removing them.

## Not affiliated

POTA Spot Helper is not affiliated with or endorsed by Parks on the Air, Inc.
Please do not add their name, logo or marks to this project, and keep the
disclaimer intact wherever it appears.
