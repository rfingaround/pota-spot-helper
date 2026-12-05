# POTA Spot Helper 0.2.0

First release. Two buttons on the pota.app spots page: **Tune** sets your rig to
the spot's frequency and mode, and **can't hear this** marks a spot you have
tried and cannot hear, so you stop re-trying it.

## Download

**One file per platform.** Pick yours, unpack it, and everything is inside — the
bridge, its startup installer, the extension, and these notes.

| Your platform | Download |
|---|---|
| Linux, x86_64 | `pota-spot-helper-0.2.0-linux-x86_64.tar.gz` |
| Linux, arm64 (Raspberry Pi etc.) | `pota-spot-helper-0.2.0-linux-aarch64.tar.gz` |
| macOS, Apple Silicon | `pota-spot-helper-0.2.0-macos-apple-silicon.tar.gz` |
| macOS, Intel | `pota-spot-helper-0.2.0-macos-intel.tar.gz` |
| Windows, 64-bit | `pota-spot-helper-0.2.0-windows-x86_64.zip` |

Unpack it and you get one folder containing:

- **the bridge** — a single static binary, nothing to install
- **its startup installer** for your platform
- **`pota-spot-helper-0.2.0.zip`** — the extension. Unzip that too, then
  `chrome://extensions` → Developer mode → **Load unpacked** → point it at the
  unzipped folder.
- these notes, and a README for the startup installer

You also need **Hamlib's `rigctld`** running and reachable on loopback. If you
already run WSJT-X, fldigi or a logger, you probably have it.

## The bridge is unsigned

Deliberate, for now. It means a one-time step on two of three platforms:

- **macOS** — the first launch is blocked. **System Settings → Privacy & Security
  → Open Anyway → Open**, then your password. It is saved as an exception after
  that. The button only appears for about an hour after you try to open it, so if
  it has gone, try opening the binary again.
- **Windows** — SmartScreen appears. **More info → Run anyway.** A brand-new
  unsigned binary has no reputation, so this shows every time for now.
- **Linux** — `chmod +x` and run it. Nothing else.

## Setup

1. **Unpack the archive for your platform.** You get one folder — bridge,
   startup installer, extension, and these notes.

2. **Install the bridge so it starts automatically.** Run the installer from
   inside that folder. All three register it for your user only, so none need
   admin:

   | Platform | Run this |
   |---|---|
   | **Linux** | `install -m 755 pota-bridge-linux-amd64 ~/.local/bin/pota-bridge` then `./install-service.sh` |
   | **Windows** | `install-service.bat` |
   | **macOS** | edit the path in `com.rfingaround.pota-bridge.plist`, copy it to `~/Library/LaunchAgents/`, then `launchctl load -w` it |

   It starts at login from then on. **Start-up order does not matter** — the
   bridge dials a fresh connection per request, so it works whether or not
   `rigctld` is up yet.

   *Just trying it once, or debugging?* Run the bridge directly instead of
   installing it. It prints your rig's power state and identity on startup:

   ```sh
   ./pota-bridge-linux-amd64          # Linux
   ./pota-bridge-darwin-arm64         # macOS Apple Silicon
   ```

3. **Load the extension.** Unzip `pota-spot-helper-0.2.0.zip` from the same
   folder, then `chrome://extensions` → Developer mode → **Load unpacked** →
   point it at the unzipped folder.

4. **Check it can see the rig.** Open the extension's settings and click
   **Test bridge**. It should report your rig.

5. **Turn off dry run** when you are ready. It is on by default.

### Uninstalling the startup service

| Platform | How |
|---|---|
| Linux | `systemctl --user disable --now pota-bridge.service`, then remove `~/.config/systemd/user/pota-bridge.service` |
| Windows | `uninstall-service.bat` |
| macOS | `launchctl unload -w ~/Library/LaunchAgents/com.rfingaround.pota-bridge.plist`, then delete the file |

### Two dry runs

There are two, and they are independent. **Either one on means nothing moves.**
The extension has one (settings, and the popup) and the bridge has its own
`-dry-run` flag. If a click does nothing, this is almost always why.

## What's in this release

- **Tune** — sets frequency *and* mode, in that order, because a spot is both.
  Reads the result back afterwards: `RPRT 0` from `rigctld` is not proof a mode
  changed, and an unrecognised token returns success while the rig stays put.
- **Can't hear this** — keyed on callsign + band + park, expiring after 15
  minutes. Local to your machine; it depends on your antenna, not anyone else's.
- **Mode capability check** — asks the rig which modes it supports and greys out
  the button for one it cannot do, rather than sending a command that would
  silently do nothing.
- **FT8/FT4 policy** — an option to retune without touching the mode, for when
  WSJT-X or a logger already owns the rig.
- **Debug log and report** — last 50 events, local only, with callsigns masked by
  default. Copy a report to the clipboard; nothing is transmitted.

## Known limits

- **Spots page only.** Not the park page, not the activations page, not the map.
- **Chrome and Chromium-family browsers.** Not Firefox.
- **No automatic updates** — it is not on the Chrome Web Store. Update by
  re-downloading and hitting Reload at `chrome://extensions`.
- **The bridge is unauthenticated** and binds loopback. Anything on your machine
  that can reach `127.0.0.1:8730` can move the rig. There is no token, because a
  token shipped inside a browser extension is not a secret.
- **One click moves the radio.** No confirmation prompt.
- **The 16px app icon is the weakest of the set** — the artwork does not
  simplify well at that size.

## Nothing leaves your machine

No telemetry, no analytics, no account, no remote service. The extension talks to
the bridge on `127.0.0.1` and to pota.app. The debug log only leaves your machine
if you copy it yourself.

## Verify your download

`SHA256SUMS` is attached. On Linux:

```sh
sha256sum -c SHA256SUMS
```

---

Not affiliated with or endorsed by Parks on the Air, Inc.

**Full documentation:** <https://rfingaround.com/pota-spot-helper/>
