# Running the bridge at startup

The bridge has to be running whenever you want to tune. There is an installer for
each platform, and all three register it **for your user only** — no admin or
root, because it only speaks TCP to loopback.

| Platform | Installer | Mechanism |
|---|---|---|
| Linux | `install-service.sh` | systemd **user** unit |
| Windows | `install-service.bat` | per-user logon task (`schtasks`) |
| macOS | `com.rfingaround.pota-bridge.plist` | launchd **agent** |

## Start-up order does not matter

The bridge dials a **fresh connection per request** — nothing is pooled or cached
at startup. So it does not matter whether `rigctld` is running first: start the
bridge early and it works the moment the rig appears.

That is why none of these definitions depend on `rigctld`. On Linux the unit uses
`Wants=network.target`, not `Requires`, and on the others there is no ordering
constraint at all.

## Linux — systemd user unit

```sh
install -m 755 pota-bridge-linux-amd64 ~/.local/bin/pota-bridge
./install-service.sh
```

It writes `~/.config/systemd/user/pota-bridge.service` with the real binary path,
then `daemon-reload` and `enable --now`.

**The one thing that catches people out:** a user unit stops when your last
session ends. On a machine you are not always logged into:

```sh
sudo loginctl enable-linger $USER
```

That is the only part that needs root, and only if you want it.

Remove:

```sh
systemctl --user disable --now pota-bridge.service
rm ~/.config/systemd/user/pota-bridge.service
```

## Windows — logon task

Put `install-service.bat` next to `pota-bridge.exe` and run it. It registers a
`schtasks` logon task for the current user — **no admin prompt**, unlike a real
service, which would need elevation and would run in session 0 where it cannot
see the user's profile.

Start it immediately without logging out:

```
schtasks /Run /TN "POTA Spot Helper bridge"
```

Remove with `uninstall-service.bat`.

## macOS — launchd agent

**Edit the path inside the plist first.** launchd does not expand `~` the way
systemd does, so `ProgramArguments` needs the absolute path written out.

```sh
cp com.rfingaround.pota-bridge.plist ~/Library/LaunchAgents/
launchctl load -w ~/Library/LaunchAgents/com.rfingaround.pota-bridge.plist
```

An **agent** (`~/Library/LaunchAgents`) and not a daemon
(`/Library/LaunchDaemons`): a daemon runs as root, which this does not need.

Logs go to `/tmp/pota-bridge.out.log` and `/tmp/pota-bridge.err.log`; the bridge
also appends to `~/.pota-bridge.log`.

**No local-network permission is involved.** The bridge talks to `127.0.0.1`
only, and macOS does not treat loopback as "local network". That would change
only if the bridge were pointed at another machine — and the design has no
cross-machine path.

## What was tested, and what was not

**Tested on Linux, on a real machine:**

- Installs and starts, `enabled` in `default.target`
- Answers `/health` with the rig's identity
- Survives `kill -9` — systemd restarts it, new PID, health 200

**Not tested:** the Windows and macOS definitions. They are written from the
documented behaviour of `schtasks` and `launchd` respectively, not run. Treat them
as a starting point and expect to adjust.
