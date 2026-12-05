# Releasing

```sh
./release.sh          # package into dist/
```

Then attach `dist/` to a GitHub release. `release.sh` publishes nothing — that is
deliberate, so packaging and publishing are separate steps.

## What a release contains

| File | What it is |
|---|---|
| `pota-spot-helper-<version>.zip` | the extension. Unzip, then Load unpacked. |
| `pota-bridge-service-<version>.zip` | the startup installers — systemd unit, launchd plist, `schtasks` scripts, and `README.md` |
| `pota-bridge-linux-amd64` / `-arm64` | the bridge |
| `pota-bridge-darwin-amd64` / `-arm64` | Intel and Apple Silicon |
| `pota-bridge-windows-amd64.exe` | the bridge |
| `SHA256SUMS` | checksums for all of the above |

The service installers are a **separate archive**, not bundled into the extension
zip — they belong with the bridge, and someone installing only the extension
should not have to download them.

**The version comes from `extension/manifest.json`.** Bump it there first — the
extension reads its own version at runtime, so that one edit covers the manifest,
the About block and the bug-report footer. `release.sh` will not disagree with it.

## The version and the tag

`extension/manifest.json` is the version. The git tag should match it: `v0.2.0`
for manifest `0.2.0`.

**The bridge has its own version** (`BRIDGE_VERSION` in `pota-bridge.py`,
`buildVersion` in `pota-bridge.go`) and it is **not** the extension's. They are
different programs with different lifecycles — the bridge can sit at 1.0 for
years while the extension moves. Both bridges must report the *same* value as
each other, since they are one API.

## Publishing

```sh
gh release create v0.2.0 \
  --repo rfingaround/pota-spot-helper \
  --title "POTA Spot Helper 0.2.0" \
  --notes-file release-notes.md \
  dist/*
```

Write `release-notes.md` for the release rather than reusing the commit log — the
commit log is for whoever reads the history, and the notes are for whoever is
deciding whether to upgrade.

## Before you publish

- [ ] `extension/manifest.json` version bumped
- [ ] `./release.sh` run clean
- [ ] `dist/SHA256SUMS` present and covering every file
- [ ] The extension zip loads: unzip it and point Load unpacked at the result
- [ ] Tag matches the manifest version

## What has been tested

The Linux startup installer is **verified on a real machine**: it installs, is
`enabled` in `default.target`, answers `/health` with the rig's identity, and
**survives `kill -9`** — systemd restarts it, new PID, health 200.

The Windows and macOS definitions are **not tested**. They are written from the
documented behaviour of `schtasks` and `launchd`, not run. Say so in the release
notes rather than implying all three are proven.

## Unsigned, and what that means for the notes

The binaries are not code-signed. Every release note should say so, because the
first run is different on two of three platforms:

- **macOS** — blocked on first launch. System Settings → Privacy & Security →
  **Open Anyway** → **Open** → password. The button only appears for about an
  hour after a failed launch.
- **Windows** — SmartScreen → **More info** → **Run anyway**. A brand-new
  unsigned binary has no reputation, so every user sees this.
- **Linux** — `chmod +x` and run.

If signing is ever bought, this section and the site's "first run" section both
need updating.
