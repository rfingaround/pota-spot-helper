# Releasing

```sh
./release.sh          # package into dist/
```

Then attach `dist/` to a GitHub release. `release.sh` publishes nothing — that is
deliberate, so packaging and publishing are separate steps.

## What a release contains

**One download per platform.** A user picks their platform, downloads one file,
unpacks it, and has everything.

| File | What it is |
|---|---|
| `pota-spot-helper-<v>-linux-x86_64.tar.gz` | bridge + systemd unit + installer + extension + notes |
| `pota-spot-helper-<v>-linux-aarch64.tar.gz` | same, arm64 |
| `pota-spot-helper-<v>-macos-apple-silicon.tar.gz` | bridge + launchd agent + extension + notes |
| `pota-spot-helper-<v>-macos-intel.tar.gz` | same, Intel |
| `pota-spot-helper-<v>-windows-x86_64.zip` | bridge + schtasks scripts + extension + notes |
| `SHA256SUMS` | checksums |

Each archive unpacks to a single top-level folder, so unzipping does not scatter
files into whatever directory the user happened to be in.

**Windows gets a `.zip`** rather than a `.tar.gz`: Explorer opens zip files
natively, and a tarball on Windows is an extra obstacle for no gain.

### Why the extension is duplicated into all five

It is ~150 KB, so five copies costs about 750 KB across the whole release. The
alternative — one shared extension zip, five bridge archives — means someone
downloads the bridge, runs it, and then has to work out that there is a *second*
download they also need. One file per platform is worth the duplication.

## The version

**The version comes from `extension/manifest.json`.** Bump it there first — the
extension reads its own version at runtime, so that one edit covers the manifest,
the About block and the bug-report footer. `release.sh` will not disagree with it.

### The version and the tag

The git tag should match the manifest: `v0.2.0` for manifest `0.2.0`.

**The bridge has its own version** (`BRIDGE_VERSION` in `bridge/pota-bridge.py`,
`buildVersion` in `bridge/go/pota-bridge.go`) and it is **not** the extension's.
They are different programs with different lifecycles — the bridge can sit at 1.0
for years while the extension moves. Both bridges must report the *same* value as
each other, since they are one API.

## Publishing

```sh
gh release create v0.2.0 \
  --repo rfingaround/pota-spot-helper \
  --title "POTA Spot Helper 0.2.0" \
  --notes-file RELEASE-NOTES.md \
  dist/*
```

Write `RELEASE-NOTES.md` for the release rather than reusing the commit log — the
commit log is for whoever reads the history, and the notes are for whoever is
deciding whether to upgrade. It is copied into every platform archive as
`README-FIRST.txt`, so it is the first thing a user sees after unpacking.

## Before you publish

- [ ] `extension/manifest.json` version bumped
- [ ] `./release.sh` run clean
- [ ] `dist/SHA256SUMS` present and covering every file
- [ ] Each platform archive unpacks to one folder with everything in it
- [ ] The extension zip inside loads: unzip it and point Load unpacked at the result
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
