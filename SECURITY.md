# Security

## What this extension does with data

- It reads spot data from pota.app's page and sends a tune command to a **local**
  bridge on `127.0.0.1`. Nothing is transmitted anywhere else.
- The debug log is stored locally (`chrome.storage.local`) and **only leaves the
  machine if you copy it yourself**. Callsigns are masked by default.
- There is no telemetry, no analytics, no account, and no remote service.

## Reporting a vulnerability

Open a private security advisory on this repository, or open an issue if it is not
sensitive. Please do not include live credentials or other people's personal data.

## Known design limits, stated honestly

These are deliberate, not oversights:

- **The bridge is unauthenticated.** Anything on the machine that can reach
  `127.0.0.1:8730` can move the rig. The bridge binds loopback by default; keep it
  that way. There is no token, because a token shipped in a browser extension is
  not a secret — anyone can unzip the `.crx`.
- **`rigctld` defaults to binding `0.0.0.0`.** Run it with `-T 127.0.0.1` unless
  you intend to expose the rig to the network.
- **The bridge is not sandboxed.** It runs as your user and can reach whatever
  `rigctld` can. It does not link `libhamlib` — it speaks the TCP text protocol —
  so it has no more access than the operator running it.
