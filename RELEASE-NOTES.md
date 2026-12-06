# POTA Spot Helper 0.3.1

Three buttons on the pota.app spots page: **Tune**, **Log** and **can't hear
this**.

0.3.0 introduced QSO logging. 0.3.1 adds the fields you asked for and fixes the
failure path.

## What's new in 0.3.1

**A TX power field.** Recorded with the QSO and sent to your logger — `power` for
N1MM, `TX_PWR` for ADIF, `TXTENTRYPOWER` for AC Log.

**It remembers what you typed.** TX power and both RST values are saved when you
submit, so the next dialog opens with them. Set your usual power once in Settings
and it is pre-filled from then on.

**The dialog no longer disappears when a log fails.** It used to be rebuilt on
failure, which destroyed it a moment after writing the error — so a failed log
looked like nothing happening at all. Now it stays open, shows the reason, keeps
what you typed, and waits for you to submit again.

## Download

**One file per platform.** Pick yours, unpack it, and everything is inside — the
bridge, its startup installer, the extension, and these notes.

| Platform | File |
|---|---|
| Linux x86_64 | `pota-spot-helper-0.3.1-linux-x86_64.tar.gz` |
| Linux arm64 | `pota-spot-helper-0.3.1-linux-aarch64.tar.gz` |
| macOS Apple Silicon | `pota-spot-helper-0.3.1-macos-apple-silicon.tar.gz` |
| macOS Intel | `pota-spot-helper-0.3.1-macos-intel.tar.gz` |
| Windows | `pota-spot-helper-0.3.1-windows-x86_64.zip` |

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
