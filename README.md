# POTA Spot Helper

Click a spot, tune the rig. Plus a local "can't hear this" mark so you stop
re-trying a station that is not coming in.

```
pota.app spot row ──► extension ──HTTP──► bridge ──TCP──► rigctld ──CAT──► rig
```

**Not affiliated with or endorsed by Parks on the Air, Inc.**

## What it does

Three buttons on each spot row on pota.app's spots page:

- **Tune** — sets the rig to the spot's frequency **and** mode.
- **Log** — records the QSO to an external logger. Hidden unless the bridge has a
  log target configured; see *QSO logging* below.
- **Can't hear this** — a local, visual-only mark. Dims the row and strikes the
  callsign so you can skip it. Never touches the rig, never leaves the machine.

It works on the spots page only. Not the park page, not `/#/activations`, not the
map.

## Why there is a bridge

A browser extension can speak HTTP(S) and WebSocket. `rigctld` speaks a raw TCP
line protocol. `fetch("http://127.0.0.1:4532")` sends an HTTP request to something
expecting `F 7177000\n` — a protocol mismatch that no permission can fix. So
something on the machine has to translate.

The bridge is that thing, and it is deliberately small: it does **not** link
libhamlib. `rigctld` already does the Hamlib work.

## Requirements

- `rigctld` running and reachable on loopback (Hamlib). Default port 4532.
- Chrome (or a Chromium-family browser that supports MV3).
- **Nothing else** — the bridge is a single static binary with no runtime.

## First run: the bridge is unsigned

The release binaries are **not code-signed**. That is deliberate for now, but it
means a one-time step on two of three platforms.

**macOS** — the right-click → Open trick no longer works. Instead:

1. Try to open it; it gets blocked.
2. **System Settings → Privacy & Security** → scroll down → **Open Anyway**.
3. The warning reappears; click **Open**.
4. Enter your login password.

Saved as an exception afterwards — normal launches from then on. The button only
appears for about an hour after you try, so if it is missing, try opening it
again. CLI equivalent: `xattr -dr com.apple.quarantine ./pota-bridge-darwin-arm64`

**Windows** — SmartScreen: **More info → Run anyway**.

**Linux** — nothing. `chmod +x` and run.

## Where this runs

**On the machine connected to the radio.** No cross-machine logic, no tunnels —
the whole path is loopback:

```
chrome ──► 127.0.0.1:8730 bridge ──► 127.0.0.1:4532 rigctld ──► serial
```

## Layout

```
extension/            the Chrome extension (MV3, load unpacked)
  manifest.json
  content.js          reads [ext-spot], injects the three buttons
  content.css         the charcoal chip, the mark styling, the log chip
  background.js       holds the bridge URL, does the fetch, debug log
  options.html/.js    settings + About
  about.js            the project's URLs, in one place
  popup.html/.js      switches, debug log, copy-report
  icons/              app icon set + the two button glyphs
bridge/
  go/                 the shipped bridge: static binary, cross-compiles
    pota-bridge.go    HTTP server, rigctld client
    loggers.go        QSO-log adapters (n1mm, log4om)
  pota-bridge.py      the reference implementation (same API)
service/              run the bridge at startup (systemd / schtasks / launchd)
site/                 the website (static, no build step)
release.sh            packages one archive per platform into dist/
```

## Running it

**1. The bridge.** On the radio machine. **Use the Go binary** — a single static
file, no runtime to install. Install it so it starts automatically:

```sh
install -m 755 pota-bridge-linux-amd64 ~/.local/bin/pota-bridge
service/install-service.sh          # systemd user unit
```

Windows (logon task) and macOS (launchd agent) installers are in `service/`.
None need admin, and **start-up order does not matter** — the bridge dials a
fresh connection per request, so it is happy to start before `rigctld` and works
the moment the rig appears.

Running it by hand is still useful for a one-off test or a debugging session. It
prints the rig power state on startup and logs every request to
`~/.pota-bridge.log`:

```sh
./pota-bridge                        # 127.0.0.1:8730 -> 127.0.0.1:4532
./pota-bridge -dry-run               # log commands, never send them
```

**To run it automatically at startup**, see `service/` — installers for Linux
(systemd user unit), Windows (logon task) and macOS (launchd agent). None need
admin, and start-up order does not matter: the bridge dials a fresh connection
per request, so it is happy to start before `rigctld`.

Build one with `bridge/go/build.sh`, or take a **release** — each platform's
archive contains the bridge, its startup installer and the extension in one
download. Prefer to read it rather than run it? `bridge/pota-bridge.py` is the
reference implementation — same API, same behaviour, stdlib only.

**But the reference bridge has no settings page.** It is configured by
command-line flags; the Go bridge is the one with the config file and the page at
`http://127.0.0.1:8730/`. The extension's *Bridge settings…* link checks before it
opens a tab, and says so rather than showing you a 404 — but if you want that page,
run the Go bridge.

**2. The extension.** `chrome://extensions` → Developer mode → **Load unpacked** →
point at `extension/`.

**3. Settings.** Default bridge URL `http://127.0.0.1:8730` — correct as-is.
**Test bridge** should return the rig's power state.

## QSO logging to an external logger

The **Log** button opens a dialog, then records the QSO to a logger. It is off
unless the bridge has a log target configured — the button is hidden rather than
offered and failing.

```sh
./pota-bridge -log-target n1mm   -log-addr 127.0.0.1:12060
./pota-bridge -log-target log4om -log-addr 127.0.0.1:2239
./pota-bridge -log-target aclog  -log-addr 127.0.0.1:1100
```

Set your callsign in the extension's settings. It is required for logging and for
nothing else; the Log button stays hidden until it is set.

### The dialog

Clicking Log does not send anything. It opens a dialog showing what will be
logged:

- **From the spot, read-only:** call, park, band, frequency, mode. These came from
the site and are sent as-is; letting them be edited would mean logging something
the spot never said.
- **Yours, editable:** RST sent, RST received, and a comment. RST defaults to
  `599` for CW and `59` for everything else.

Nothing leaves until you press **Log it**. Escape or Cancel sends nothing.

**Why a dialog at all:** the first version sent whatever the spot carried, which
meant every QSO went into a permanent log with RST `59` and no note, and the
operator never saw what was being recorded. For a contact that goes into a log,
that is the wrong default.

**There is no single "inbound log" protocol.** Loggers implement different ones,
and they differ at the transport level, not just in field names:

| Target | Transport | Format |
|---|---|---|
| `n1mm` | UDP, default 12060 | XML `<contactinfo>` |
| `log4om` | UDP, operator-set port | a single ADIF record (`ADIF_MESSAGE`) |
| `aclog` | TCP, default 1100 | `<CMD>…</CMD>` envelopes, N3FJP control API |

Adding another means implementing `logAdapter` in `bridge/go/loggers.go` and
registering it; nothing else changes.

**Three things the adapters do differently, all deliberate:**

- **The mode.** N1MM's canonical phone mode is `SSB`; ADIF 3.x deprecated `SSB` in
  favour of `USB`/`LSB`. So the same QSO goes out as `SSB` to N1MM and `LSB` to
  Log4OM. Collapsing them logs the wrong mode, quietly.
- **The POTA reference.** N1MM has no field for it, so it goes in the comment as
  `US-6888 Park Name`, which is the convention several loggers parse. ADIF has
  `SIG=POTA` and `SIG_INFO=US-6888`. AC Log has no field either, so it also goes in
  the comment.
- **AC Log needs a flow, not a record.** N3FJP's API drives its user interface:
  set the call, `CALLTAB` for the dupe check, fill the fields, then `ENTER` to
  commit. Sending a record in one message does nothing.

### Not verified against a real logger

Built against the documented and reverse-engineered formats, and verified with a
UDP listener and a stand-in AC Log: the packets and commands are well-formed and
carry the right fields, including the 32-hex `ID` N1MM requires. **Nobody involved
runs one of these loggers, so "it lands in the log" is untested.** Treat it as
such until someone with the actual program confirms it.

## Choosing how the rig is reached

By default the bridge drives the rig through `rigctld`, which is cross-platform
and works with any rig Hamlib supports. It can instead go through **AC Log**:

```sh
./pota-bridge -rig-control aclog -aclog-addr 127.0.0.1:1100
```

**Why you might want that:** if the rig is tuned through `rigctld`, AC Log never
learns it moved, so its display and bandmap go stale. Tuning through AC Log keeps
it in sync.

**What it costs — this is not a like-for-like swap:**

| | `rigctld` (default) | `aclog` |
|---|---|---|
| Platforms | Linux, macOS, Windows | **Windows only** — AC Log is |
| Rigs | anything Hamlib drives | only what AC Log drives |
| Mode set | yes | **no** — band and mode follow the frequency on the rig side |
| Read-back verification | yes | **no** — AC Log reports its own view, not the rig's |
| Mode capability check | yes (`M ?`) | **no** — no equivalent exists |
| Needs AC Log running | no | **yes** |

Two consequences worth stating plainly, because the bridge reports them rather
than hiding them:

- **`/tune` sets the frequency only.** N3FJP's `set_band` and `set_mode` are
  unavailable while its rig interface is on, and `change_freq` requires it on.
  There is no setting where all three work.
- **The response says `no read-back verification is possible on this path`.**
  The bridge cannot tell whether the rig moved. That check is the thing that
  catches a silently-ignored command, and on this path it is gone.

## Two dry runs — read this before wondering why nothing moved

| Dry run | Set where | Stops |
|---|---|---|
| **Extension** | Settings, or the popup checkbox | the extension sending at all |
| **Bridge** | the `-dry-run` flag on the bridge | the bridge writing to rigctld |

**Either one on means nothing moves, and they are independent.** The extension's
is on by default. The popup shows both.

## What one Tune click sends

```
F <hz>\n        e.g. F 7177000     (ext-freq is kHz; x1000)
M <token> 0\n   e.g. M LSB 0       (mode from ext-mode, mapped to Hamlib)
```

Frequency first, then mode — a spot is both, and that is the order a rig is
retuned by hand.

**The passband is `0`, deliberately.** That is Hamlib's `RIG_PASSBAND_NORMAL`, so
a tune also selects the mode's **default filter width**. That is wanted: tuning to
a spot sets the rig up for the spot. (`-1` = `RIG_PASSBAND_NOCHANGE` would
preserve your own width instead — one line to change if that is ever preferred.)

Mode mapping: most pass through (`CW`, `LSB`, `USB`, `AM`, `FM`, `RTTY`).
**`FT8`/`FT4` → `PKTUSB`** (DATA-USB).

### FT8/FT4 and WSJT-X

A spot is a frequency *and* a mode, so tuning sets both. If another program
(WSJT-X, a logger) already owns the rig over `rigctld`, two clients both setting
the mode will fight. Settings has an option: **frequency only, leave the mode
alone**, for FT8/FT4 spots. CW/SSB/RTTY always set the mode.

## CW XIT — a transmit offset for CW

Calling a CW activator slightly off their frequency is normal practice, and doing
it by menu is the reason people stop doing it. **CW XIT offset** on the bridge's
settings page is a signed number of Hz (`+250`, `-250`); it is a **bridge**
setting, not an extension one.

*Requested by [Dan Muntz, WD4DAN](https://github.com/danohman).*

**The rule, in one sentence:** the offset is sent only when a tune lands the rig
in a **CW mode**; on any other mode XIT is switched off.

```
CW spot   →  F <hz>   M CW 0    Z +250   U XIT 1
SSB spot  →  F <hz>   M LSB 0               U XIT 0
```

Three things worth knowing about how that is decided:

- **From the mode the rig reports, not the mode asked for.** A frequency-only tune
  (an FT8 spot when WSJT-X owns the rig) leaves the mode untouched, so the request
  says nothing about whether the contact is CW — the read-back does. Tuning to a
  CW spot from a rig already in CW turns XIT on; from a rig in USB it turns it off.
- **Two writes, not one.** `Z <hz>` sets the offset and `U XIT 1` activates it.
  Setting an offset does **not** switch XIT on by itself — Hamlib's own docs say so,
  and the FTDX-10 needs its TX clarifier flag set separately. A version that sent
  only the offset would look like it worked and transmit on the dial frequency.
- **The offset is set every time, not remembered by the rig.** `F <hz>` resets the
  FTDX-10's clarifier offset to zero, so the bridge writes `Z` on every CW tune
  rather than relying on the rig to have kept it. The order — `F`, `M`, `Z`,
  `U XIT` — is load-bearing and verified on the rig: `Z` before `F` is discarded.

| | |
|---|---|
| Range | `±9990` Hz — the FTDX-10's clarifier range. Anything larger is **refused**, not clamped |
| Off | blank or `0`. The rig's XIT is then never touched at all |
| Set where | the bridge settings page (`http://127.0.0.1:8730/`) or `-cw-xit HZ` |
| Needs | **rig control: rigctld.** AC Log has no equivalent command, so with AC Log selected a tune says the offset was not applied and the rig's XIT is left as it was |
| Capability | `u ?` is queried; the popup reports `yes` / `no` / `unknown` rather than treating a failed query as "this rig cannot do XIT" |
| Verified | yes — after writing, the bridge reads `z` and `u XIT` back and compares. `RPRT 0` is not proof: an unsupported argument is accepted and ignored |

**A failed XIT write does not fail the tune.** Frequency and mode are right, so the
tune reports success and the offset is named in its own field (`"tune succeeded
but XIT did not: …"`) — and in the popup, and on the Tune button, which shows
`XIT +250 Hz` when it was applied.

**Why it is a bridge setting:** the extension cannot know the offset, and should
not. The bridge owns what is sent to the rig, so there is one place to look when
wondering what a click will do.

### Verified on the FTDX-10

The command mapping is checked against Hamlib 4.7's FTDX-10 backend and the
FTDX-10 CAT manual (`Z` → `RC;`/`RU;`/`RD;`, `U XIT` → `XT1;`/`XT0;`), and the
whole path was **run against the real radio on 2026-12-06**, rigctld 4.7.2 on elf.
What was confirmed:

- `u ?` on the FTDX-10 reports `XIT`, so the capability check says `yes`.
- A tune to a CW spot sends `F`, `M CW 0`, `Z 250`, `U XIT 1`; the rig then reads
  back `z 250` and `u XIT 1`. **The offset is applied.**
- A tune to an SSB spot sends `F`, `M USB 0`, `U XIT 0` and no `Z`; the rig reads
  back `u XIT 0`. **It is switched off.**
- `F <hz>` resets the clarifier offset to zero — `Z 250` then `F` reads back as
  `z 0`. That is why `Z` comes last, and why the offset is written on every CW
  tune rather than assumed to persist.

**Still untested: the transmitted signal.** Nothing here was checked on the air.
No QSO has been made with XIT engaged, and the offset was read back over CAT
rather than observed on a receiver. What is proven is that the rig accepts the
commands and holds the state; what is not is that the resulting signal lands where
it should.

## The "can't hear this" mark

- Keyed on **callsign + band + park**. Band because it is a propagation statement;
  park because an activator moves between parks.
- **TTL 15 minutes** — roughly the life of a spot. The mark is about right now.
- Stored in `chrome.storage.local`, **not** synced — it depends on this station's
  antenna and location.
- The row dims and the callsign is struck through. It does **not** hide the spot,
  so the mark stays reversible.

## Debug log and bug reports

The popup has **Show debug log** (last 50 events, local only) and **Copy report to
clipboard**, which gathers the environment — extension, browser, platform,
date/time, bridge version, Hamlib version, rig model, and the last 20 log lines.

The report is **copied, not sent**. Nothing is transmitted; paste it wherever you
are filing. Callsigns are masked by default.

## Endpoints

| Method | Path | Does |
|---|---|---|
| GET | `/health` | bridge up, rigctld reachable, rig power, Hamlib/rig info, supported modes, logging config, rig-control path |
| GET | `/get` | current frequency and mode |
| POST | `/tune` | `{"hz": 7177000, "mode": "LSB"}` → `F` then `M` |
| POST | `/log` | `{"callsign": "AF8E", "mycall": "N0NRD", "hz": 7042500, "band": "40M", "mode": "CW", "ref": "US-1968"}` |

`mode` may be omitted from `/tune`: only the frequency is set and the mode is
left alone. `/log` is refused with a clear message when no log target is
configured, rather than failing silently. With `-rig-control aclog`, `/tune` sets
the frequency only and the response says the mode was not set.

## Four things that will bite you

**`RPRT -20` is `RIG_EPOWER` — "rig not powered on".** `rigctld` latches power
state *per connection*, so a connection opened while the radio was off keeps
returning `-20` after it is switched on. The bridge opens a fresh connection per
request and checks `\get_powerstat` first, so "radio is off" is reported as
itself rather than as a bridge failure.

**`RPRT 0` does not mean the mode changed.** An unrecognised mode token returns
`RPRT 0` and the rig silently stays put. The bridge **reads frequency and mode
back after every tune and compares**, so a wrong mode is reported as
`asked NOPE, rig reports LSB` rather than as success.

**`rigctld` defaults to binding `0.0.0.0`** — the whole network. Run it with
`-T 127.0.0.1`.

**Reload the extension after editing any `.js`.** A content-script change does not
take effect otherwise, and the symptom looks like your fix did nothing.

## Assets

`extension/icons/` holds the app icon set (16/20/32/48/128 + a 512 master) and the
two button glyphs as SVG. `ICON-BRIEF.md` and `art-notes/` hold the design specs
the artwork was produced against.

The button glyphs sit on a **charcoal chip** (`.psh-chip`), not directly on the
page. Their palette assumes a dark background, and pota.app is a light theme —
without the chip the white and silver parts vanish. The chip is also what marks
the buttons as ours rather than the site's.

## Naming, in the code

Everything the extension adds to the page is prefixed **`psh-`** — classes
(`psh-btn`, `psh-chip`), state modifiers (`psh-on`, `psh-dryrun`,
`psh-unsupported`), the row marker (`data-psh`) and the CSS custom property
(`--psh-accent`). Short, and it cannot collide with pota.app's own classes.

Two of them are **behavioural hooks, not styling** — `psh-tune` and `psh-mark`
exist so the click handler can tell which button was pressed and so a spot's mark
state can be found. They have no CSS rules, deliberately.

## Distribution

**Not published to the Chrome Web Store, by decision.** It is installed unpacked:
`chrome://extensions` → Developer mode → **Load unpacked**.

That is deliberate, not an oversight, and it means:

- **No store review, no listing, no developer account, no store images.**
- **No automatic updates.** Updating means re-pulling the repo and hitting
  Reload at `chrome://extensions`. Worth stating on the site, because people
  reasonably expect extensions to update themselves.

## Not done yet

- Only the spots page.
- A hand-tuned 16px app icon would be better than the downscaled one.
- **Release binaries are unsigned.** No CI, no release process yet.
- Firefox — the background script differs; the rest is portable.
- **The Windows and macOS service definitions are untested** — written from
  documented behaviour, not run. The Linux one is tested on a real machine.

## The website

`site/` holds a static page for
<https://rfingaround.com/pota-spot-helper/> — **live**. One HTML file, no build
step, with **real screenshots** taken against live pota.app with the extension
loaded. See `site/README.md` for how to deploy it.

## Contributing

See `CONTRIBUTING.md`. The short version: two dry runs, the pota.app `ext-hooks`
contract is deliberate, and `RPRT 0` from rigctld is not proof a mode changed.

## Security

See `SECURITY.md`. The short version: the bridge is unauthenticated by design and
binds loopback; nothing is transmitted anywhere; the debug log only leaves the
machine if you copy it.

## License

MIT — see `LICENSE`.

Not affiliated with or endorsed by Parks on the Air, Inc.
