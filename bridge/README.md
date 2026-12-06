# The bridge

Turns HTTP into the raw TCP that `rigctld` speaks. Two implementations, **one
API** — same endpoints, same request and response shapes, same behaviour.

```
go/          the shipped one. Single static binary, no runtime, cross-compiles.
pota-bridge.py   the original, stdlib-only Python. Kept as a reference.
```

**Use the Go one.** The Python version is kept because it is the one that was
verified line by line against the real rig first, and because it is easier to
read when working out what the Go version is supposed to do. If they ever
disagree, the Python one is what the behaviour was derived from.

### The two are not interchangeable in one respect

**The Go bridge has a settings page at `http://127.0.0.1:8730/`. The Python one
does not** — it is configured entirely by command-line flags and keeps no settings
file. The extension's *Bridge settings…* link opens the bridge URL root, so on the
Python bridge that link has nowhere to go.

It does not open a broken tab. The extension checks what the bridge serves at its
root first: HTML opens the page, anything else reports "no settings page here" and
says which bridge has one. The Python bridge itself answers `GET /` with a page
explaining the same thing, so arriving there directly is equally clear.

**If you want the settings page, run the Go bridge.** That is the one the releases
ship.

## Building

```sh
cd go
./build.sh              # all targets into dist/
./build.sh linux        # just one
```

Needs only a Go toolchain. Any platform can build all of them:

| Target | Binary |
|---|---|
| Linux | `pota-bridge-linux-amd64`, `-arm64` |
| macOS | `pota-bridge-darwin-amd64` (Intel), `-arm64` (Apple Silicon) |
| Windows | `pota-bridge-windows-amd64.exe` |

~6-7 MB each, static, `CGO_ENABLED=0`.

## Running

```sh
./pota-bridge                        # 127.0.0.1:8730 -> 127.0.0.1:4532
./pota-bridge -dry-run               # log commands, never write to the rig
./pota-bridge -rigctld 192.0.2.10:4532   # rigctld on another box (example address)
./pota-bridge -log -                  # no log file
```

## Unsigned, and what that costs the user

These are **not code-signed**. That is a deliberate v1 decision: signing costs
money per year and the audience already installs unsigned radio software. But it
means a first-run step on two of the three platforms.

**macOS** — the old right-click → Open trick no longer works. The current flow:

1. Try to open it; it gets blocked.
2. **System Settings → Privacy & Security**, scroll down, click **Open Anyway**.
3. The warning reappears; click **Open**.
4. Enter your login password.

It is then saved as an exception and launches normally from then on. Note the
button **only appears for about an hour after you try to open it** — if it has
gone, try opening the binary again.

CLI equivalent: `xattr -dr com.apple.quarantine ./pota-bridge-darwin-arm64`

**Windows** — SmartScreen: **More info → Run anyway**. A brand-new unsigned
binary has no reputation, so every user sees this the first time.

**Linux** — nothing. `chmod +x` and run.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/health` | — | bridge up, rigctld reachable, rig power, Hamlib/rig identity |
| GET | `/get` | — | current frequency and mode |
| POST | `/tune` | `{"hz":7177000,"mode":"LSB"}` | per-command results + read-back |

`mode` may be omitted or empty: only the frequency is set and the rig's mode is
left alone. That is the FT8/FT4 policy path.

HTTP status: **200** success, **400** bad request, **502** rig refused or did not
do what was asked.

### Two paths that exist only to explain themselves

| Path | On the Go bridge | On the Python bridge |
|---|---|---|
| `GET /` | the settings page | an HTML page saying this bridge has none, and what to do instead |
| `GET /api/config` | the settings API | the same page — there is no config to read or write |

Neither is an error the user caused. Both used to be a bare
`{"error": "unknown path"}`, which is what a user saw in a new tab after clicking
*Bridge settings…* on the reference bridge. A 404 that explains the difference
between the two bridges is worth the twenty lines.

## Two things the code does on purpose — do not "simplify" them

**A fresh TCP connection per request.** `rigctld` latches power state *per
connection*, so a connection opened while the radio was off keeps returning
`RPRT -20` (`RIG_EPOWER`) after it is switched on. Pooling would poison every
later request.

**Read-back after every tune.** `RPRT 0` does **not** mean the mode changed — an
unrecognised mode token returns success and the rig silently stays put. So every
tune reads frequency and mode back and compares, and reports
`asked NOPE, rig reports LSB` rather than claiming success.
