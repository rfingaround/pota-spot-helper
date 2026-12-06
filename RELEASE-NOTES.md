# POTA Spot Helper 0.3.2

Three buttons on the pota.app spots page: **Tune**, **Log** and **can't hear
this**.

0.3.0 introduced QSO logging, 0.3.1 added the fields you asked for. 0.3.2 adds a
CW transmit offset, and fixes the "Bridge settings…" link on the reference
bridge.

## What's new in 0.3.2

**CW XIT offset.** A signed number of Hz on the bridge's settings page. When you
Tune a spot that lands the rig in a CW mode, the offset is applied — so calling
slightly off an activator's frequency is one click instead of a menu. On any
other mode XIT is switched off.

*Requested by [Dan Muntz, WD4DAN](https://github.com/danohman).*

```
CW spot   →  F <hz>   M CW 0    Z +250   U XIT 1
SSB spot  →  F <hz>   M LSB 0               U XIT 0
```

Three details that matter:

- **It is decided from the mode the rig reports, not the mode requested.** A
  frequency-only tune — an FT8 spot with WSJT-X owning the rig — leaves the mode
  untouched, so only the rig can say whether this is a CW contact.
- **Two commands, not one.** Setting an offset does not switch XIT on by itself;
  `U XIT 1` does. One command would have looked like it worked and transmitted on
  the dial frequency.
- **The offset is written on every CW tune.** `F <hz>` resets the FTDX-10's
  clarifier offset to zero, so the bridge sets it each time rather than trusting
  the rig to have kept it. The command order — `F`, `M`, `Z`, `U XIT` — is
  load-bearing: `Z` before `F` is discarded.

Off by default, range `±9990` Hz (the FTDX-10's clarifier range — larger values
are refused, not clamped), and it needs **rig control: rigctld**: AC Log has no
equivalent command, and a tune says so rather than silently ignoring it.

After writing, the bridge reads the rig's XIT state back and compares — because
`RPRT 0` is not proof here either. A rig that cannot be read back is reported as
*unverified*, not as a mismatch.

**Where you can see it:** the popup shows the configured offset; a Tune that
applied it shows `XIT +250 Hz` on the button; and the debug log records it with
the rest of the tune.

**Verified on the FTDX-10.** Run against the real radio on 2026-12-06 with
rigctld 4.7.2: a CW tune sets the offset and the rig reads back `z 250`,
`u XIT 1`; an SSB tune clears it (`u XIT 0`, no `Z` sent); and `u ?` reports
`XIT` supported.

**Still untested: the signal itself.** No QSO has been made with XIT engaged, and
the offset was read back over CAT rather than seen on a receiver — so what is
proven is that the rig accepts the commands and holds the state, not that the
signal lands where it should.

## Fixed in 0.3.2

**"Bridge settings…" no longer opens a page of raw JSON.** On the Python
reference bridge (`pota-bridge.py`), that link opened the bridge's root and got
`{"error": "unknown path"}` — because the reference bridge has no settings page
at all. It is configured by command-line flags and keeps no config file; the Go
bridge is the one with the page.

Three changes, because the wrong answer was available in three places:

- **The extension checks before it opens a tab.** It looks at what the bridge
  serves at its root: HTML opens the settings page, anything else reports "no
  settings page at this address" and says which bridge has one — in the settings
  page's own status area, where the answer is readable, instead of in a stray tab.
- **The reference bridge explains itself.** `GET /` and `GET /api/config` now
  answer with a short page saying this bridge has no settings page, that every
  setting is a command-line flag, and where to get the bridge that does have one.
- **The docs say it too**, so the distinction is visible before it is discovered.

*Reported by [Dan Muntz, WD4DAN](https://github.com/danohman).*

### A correction

The first version of these notes said the CW XIT offset *survives being switched
off*, so returning to a CW spot would restore it. **That was wrong.**

Switching XIT off does leave the offset alone — but the frequency change in the
same tune resets the FTDX-10's clarifier offset to zero first, so the offset is
already gone by the time XIT is switched off. The claim described a command
sequence that never happens.

Nothing behaves differently as a result: the offset is written on **every** CW
tune from the bridge's own setting, so it is always correct where it matters. It
was the description that was wrong, not the code. Corrected here, in the README,
and on the site.

Found by testing against the real radio rather than a stand-in. The test that
asserted the same wrong thing has been fixed, and the stand-in rig now models the
reset so a wrong command order fails the suite instead of passing it.

## Download

**One file per platform.** Pick yours, unpack it, and everything is inside — the
bridge, its startup installer, the extension, and these notes.

> **Note on these archives.** The notes inside each archive (`README-FIRST.txt`)
> were refreshed after release, when the CW XIT documentation was corrected — see
> *A correction* below. The bridge binaries are the same ones released first; only
> the text changed.

| Platform | File |
|---|---|
| Linux x86_64 | `pota-spot-helper-0.3.2-linux-x86_64.tar.gz` |
| Linux arm64 | `pota-spot-helper-0.3.2-linux-aarch64.tar.gz` |
| macOS Apple Silicon | `pota-spot-helper-0.3.2-macos-apple-silicon.tar.gz` |
| macOS Intel | `pota-spot-helper-0.3.2-macos-intel.tar.gz` |
| Windows | `pota-spot-helper-0.3.2-windows-x86_64.zip` |

`SHA256SUMS` is attached if you want to verify them.

## The binaries are not code-signed

**macOS** — the first launch is blocked. Try to open it, then **System Settings →
Privacy & Security**, scroll down, **Open Anyway**, and enter your password. The
button only appears for about an hour after the blocked attempt, so try opening
it again if it is missing.

**Windows** — SmartScreen warns. **More info → Run anyway.**

**Linux** — nothing to override.

## Setup

1. **Unpack** the archive for your platform.
2. **Install the bridge** so it starts automatically:
   ```sh
   ./install-service.sh          # Linux and macOS
   install-service.bat           # Windows
   ```
   It asks which logger you use, and can be changed later.
3. **Load the extension** — `chrome://extensions`, Developer mode, **Load
   unpacked**, and choose the `extension` directory. There is no automatic
   update, so re-pull and hit Reload when a new version lands.
4. **Set your callsign** in the extension's Settings. Logging stays off until you
   do.
5. **Turn off dry run** when you want the rig to actually move.

## Requirements

The bridge talks to `rigctld` on the same machine, so you need Hamlib:

```sh
rigctld -m 1042 -r /dev/ttyUSB0 -s 38400 -T 127.0.0.1
```

`-T 127.0.0.1` matters — without it rigctld listens on the whole network.

## What it does with your data

Nothing leaves your machine, **with one exception**.

The extension talks to the bridge on loopback. The bridge talks to rigctld and to
your logger. No telemetry, no account, no remote service.

**The exception is Re-spot.** If you are signed in to pota.app, the log dialog
grows a second button that posts a spot to `api.pota.app` as you. That is a public
post under your callsign, which is why it only appears when you are signed in and
why it shows you the exact text before sending. It appends `[via RF-PSH]`, and
that cannot be removed.

## Known limits

- **Spots page only.** Not the park page, not activations.
- **The extension sends nothing anywhere except a re-spot you press yourself.**
- **Logging to a real logger is untested by the authors.** The packets are correct
  as far as each documented format goes, and a stand-in receiver confirms their
  shape — but nobody involved runs N1MM, Log4OM or AC Log. If a QSO does not
  appear, the extension's debug log has what was sent.
- **One click moves the radio.** There is a dry run.
- **Firefox is not supported.** The background script differs.

## Not affiliated

Not affiliated with or endorsed by Parks on the Air, Inc.

## Licence

MIT. Icon and glyph artwork by RFingAround.
