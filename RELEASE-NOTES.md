# POTA Spot Helper 0.3.0

Three buttons now: **Tune**, **Log** and **can't hear this**.

## What's new

**Log a QSO to an external logger.** A third button records the contact —
callsign, park, frequency, band, mode, time — to N1MM, Log4OM, or anything that
speaks one of their inbound formats.

It only appears when it can work. It needs a callsign in the extension's settings
and a log target on the bridge:

```sh
./pota-bridge -log-target n1mm   -log-addr 127.0.0.1:12060
./pota-bridge -log-target log4om -log-addr 127.0.0.1:2239
```

Three targets ship: **N1MM** (XML over UDP), **Log4OM** (an ADIF record over UDP)
and **N3FJP AC Log** (its `<CMD>` control API over TCP).

Two things worth knowing:

- **There is no single "inbound log" protocol.** Loggers differ at the transport
  level, not just in field names.
- **Not verified against a real logger.** The packets and commands are verified
  well-formed — including against a stand-in AC Log — but nobody involved runs
  these loggers. Treat "it lands in the log" as untested until you confirm it —
  and tell us if it does not.

## Optional: let AC Log drive the rig

```sh
./pota-bridge -rig-control aclog -aclog-addr 127.0.0.1:1100
```

Tuning through AC Log keeps its display and bandmap in sync, which `rigctld` does
not. It costs Linux and macOS (AC Log is Windows-only), and gives up setting the
mode, the read-back check and the mode capability check. **It is a choice, not a
replacement** — `rigctld` remains the default.

## Fixed

- **The mode capability check never actually ran in the browser.** The content
  script's `fetch()` to the bridge was blocked as mixed content — pota.app is
  HTTPS, the bridge is HTTP. It now goes through the service worker, like `/tune`
  already did. Unsupported modes are correctly greyed out.
- **The Log button sent the Hamlib mode token.** A data-mode QSO went out as
  `PKTUSB`, which no logger recognises. It now sends the spot's own mode.

## Download

**One file per platform.** Pick yours, unpack it, and everything is inside — the
bridge, its startup installer, the extension, and these notes.

| Your platform | Download |
|---|---|
| Linux, x86_64 | `pota-spot-helper-0.3.0-linux-x86_64.tar.gz` |
| Linux, arm64 (Raspberry Pi etc.) | `pota-spot-helper-0.3.0-linux-aarch64.tar.gz` |
| macOS, Apple Silicon | `pota-spot-helper-0.3.0-macos-apple-silicon.tar.gz` |
| macOS, Intel | `pota-spot-helper-0.3.0-macos-intel.tar.gz` |
| Windows, 64-bit | `pota-spot-helper-0.3.0-windows-x86_64.zip` |

Unpack it and you get one folder containing:

- **the bridge** — a single static binary, nothing to install
- **its startup installer** for your platform
- **`pota-spot-helper-0.3.0.zip`** — the extension. Unzip that too, then
  `chrome://extensions` → Developer mode → **Load unpacked** → point it at the
  unzipped folder.
- these notes, and a README for the startup installer

You also need **Hamlib's `rigctld`** running and reachable on loopback. If you
already run WSJT-X, fldigi or a logger, you probably have it.

## Upgrading from 0.2.0

Replace the bridge binary and reload the extension. If you set up the startup
service, the binary is at `~/.local/bin/pota-bridge` on Linux — overwrite it and
`systemctl --user restart pota-bridge`.

Nothing to reconfigure. Your callsign is new and optional; set it only if you
want QSO logging.

