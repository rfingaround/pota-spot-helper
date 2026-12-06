#!/usr/bin/env python3
"""
pota-bridge.py — HTTP -> rigctld adapter for POTA Spot Helper.

WHY THIS EXISTS
---------------
A browser extension can speak HTTP(S) and WebSocket. rigctld speaks a raw TCP
line protocol. `fetch("http://127.0.0.1:4532")` sends an HTTP request to
something expecting "F 7177000\\n" — a protocol mismatch no permission can fix.
So something on the machine has to translate. This is that thing, and it is
deliberately small: it does NOT link libhamlib, it just shuffles bytes.

    extension --HTTP--> this --raw TCP--> rigctld --CAT--> rig

Stdlib only. Runs on Linux, Windows and macOS unchanged.

USAGE
-----
    ./pota-bridge.py                        # 127.0.0.1:8730 -> 127.0.0.1:4532
    ./pota-bridge.py --port 8730 --rigctld 127.0.0.1:4532
    ./pota-bridge.py --dry-run              # log, never write to the rig

ENDPOINTS
---------
    GET  /health      bridge + rigctld + rig power state
    GET  /get         current frequency and mode
    POST /tune        {"hz": 7177000, "mode": "LSB"}  -> F then M

NOTE ON -20
-----------
`RPRT -20` is RIG_EPOWER, "rig not powered on". rigctld latches power state per
connection, so a connection opened while the radio was off keeps returning -20
after it is switched on. This bridge therefore:
  * opens a FRESH connection per request (never reuses), and
  * checks \\get_powerstat first, so "radio is off" is reported as its own thing
    rather than dressed up as a bridge failure.
"""

import argparse
import json
import os
import socket
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RIGCTLD_HOST = "127.0.0.1"
RIGCTLD_PORT = 4532
TIMEOUT = 3.0
DRY_RUN = False
# CW XIT: a transmitter offset in Hz, applied on a tune that lands in a CW mode
# and switched off on any other mode. 0 means the feature is off and the rig's XIT
# is never touched. See do_xit().
CW_XIT_OFFSET = 0
# The FTDX-10 clarifier range (CAT manual, RU/RD: 0000-9990 Hz). Hamlib's backend
# declares max_xit = 9999; 9990 is the tighter and the real one. Kept in step with
# maxXITHz in the Go bridge — the two are one API.
MAX_XIT_HZ = 9990
LOG_PATH = os.path.expanduser("~/.pota-bridge.log")
# Must match buildVersion in the Go bridge. The two are one API and report the
# same version, so a bug report says which bridge regardless of implementation.
BRIDGE_VERSION = "1.0"
_CAPS_CACHE = None
_SUPPORTED_FUNCS = None

# Served at `/` when someone opens the bridge URL expecting a settings page.
#
# This is the REFERENCE bridge: it is configured by command-line flags and has no
# settings file, so there is nothing to show and nothing to save. The Go bridge
# does have a settings page at this URL, which is why the extension's link points
# here — so a user running this one lands on a page that would otherwise be a
# bare 404 saying "unknown path".
NO_SETTINGS_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>POTA Spot Helper — bridge</title>
<style>
  :root { --ink:#1a1a1a; --dim:#5a5a5a; --line:#e2e2e2; --bg:#fbfaf8; }
  @media (prefers-color-scheme:dark){
    :root { --ink:#e8e6e3; --dim:#a09c97; --line:#33302c; --bg:#191817; }
  }
  body { margin:0; padding:2rem 1rem; background:var(--bg); color:var(--ink);
         font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:44rem; margin:0 auto }
  h1 { font-size:1.3rem; margin:0 0 .2rem }
  h2 { font-size:1rem; margin:1.6rem 0 .4rem }
  .sub { color:var(--dim); margin:0 0 1.4rem }
  code { font-family:ui-monospace,Menlo,Consolas,monospace;
         background:rgba(128,128,128,.12); padding:0 .25rem; border-radius:3px }
  pre { background:rgba(128,128,128,.12); padding:.6rem .8rem; border-radius:4px;
        overflow-x:auto }
  .why { border-left:3px solid #f9a825; padding-left:.7rem; color:var(--dim);
         font-size:.9rem }
  ul { padding-left:1.2rem }
</style>
</head>
<body>
<main>
  <h1>This bridge has no settings page</h1>
  <p class="sub">It is running, and it is answering — there is just nothing here.</p>

  <p class="why">
    You are running <code>pota-bridge.py</code>, the <strong>reference</strong>
    implementation. The shipped Go bridge serves a settings page at this address;
    this one is configured entirely by command-line flags and keeps no settings
    file. So the page the extension links to does not exist on this bridge.
  </p>

  <h2>What to do instead</h2>
  <p>Every setting is a flag. Restart the bridge with the ones you want:</p>
  <pre><code>./pota-bridge.py --port 8730 --rigctld 127.0.0.1:4532
./pota-bridge.py --dry-run              # never write to the rig
./pota-bridge.py --cw-xit 250           # CW transmit offset, Hz</code></pre>

  <h2>Or use the bridge with a settings page</h2>
  <p>
    The Go bridge is the one that ships, and it has a settings page here — a
    config file, a form, and command-line flags that override it. One static
    binary, no Python needed:
  </p>
  <ul>
    <li><a href="https://github.com/rfingaround/pota-spot-helper/releases">Downloads</a>
        — one archive per platform, bridge and extension together.</li>
    <li>Read it first if you prefer:
        <a href="https://github.com/rfingaround/pota-spot-helper/blob/main/bridge/pota-bridge.py">the reference</a>
        is what this process is.</li>
  </ul>

  <h2>Is it working?</h2>
  <p>
    <a href="/health">/health</a> reports the bridge, the rig's power state and
    the rig's identity. If that answers, the bridge is fine and the extension will
    reach it.
  </p>
</main>
</body>
</html>
"""

# Hamlib error codes we care about naming (rig.h, enum rig_errcode_e)
HAMLIB_ERRORS = {
    -1: "RIG_EINVAL invalid parameter",
    -2: "RIG_ECONF invalid configuration",
    -5: "RIG_ETIMEOUT communication timed out",
    -6: "RIG_EIO IO error",
    -8: "RIG_EPROTO protocol error",
    -9: "RIG_ERJCTED command rejected by the rig",
    -11: "RIG_ENAVAIL function not available on this rig",
    -20: "RIG_EPOWER rig not powered on",
}


# ---------------------------------------------------------------------------
# logging
# ---------------------------------------------------------------------------
def log(msg):
    """Print AND append to LOG_PATH.

    The file matters: the terminal scrolls, and when something is intermittent the
    only evidence is what was written down at the time. Every request logs the
    exact Hz asked for and the exact Hz the rig reports back — enough to tell a
    wrong-command bug from a wrong-spot bug from a rig that did not move.
    """
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    print("  " + msg, flush=True)
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass  # a log we cannot write must never break a tune


# ---------------------------------------------------------------------------
# rigctld conversation
# ---------------------------------------------------------------------------
class RigctldError(Exception):
    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def rigctld_send(commands):
    """Send newline-terminated commands on ONE fresh connection; return replies.

    A fresh connection per call is deliberate: rigctld caches power state per
    connection, and a stale "off" latch would poison every later request.
    """
    with socket.create_connection((RIGCTLD_HOST, RIGCTLD_PORT), timeout=TIMEOUT) as sock:
        sock.settimeout(TIMEOUT)
        stream = sock.makefile("rwb")
        replies = []
        for cmd in commands:
            stream.write((cmd + "\n").encode("ascii"))
            stream.flush()
            replies.append(stream.readline().decode("ascii", "replace").strip())
        return replies


def check_reply(reply, what):
    """rigctld answers 'RPRT 0' on success, 'RPRT -n' on failure."""
    if reply.startswith("RPRT "):
        try:
            code = int(reply.split()[1])
        except (IndexError, ValueError):
            raise RigctldError(f"{what}: unparseable reply {reply!r}")
        if code != 0:
            named = HAMLIB_ERRORS.get(code, f"hamlib error {code}")
            raise RigctldError(f"{what}: {named}", code=code)
    return reply


def dump_caps():
    """Ask rigctld for the rig's capabilities — model, port type, Hamlib version.

    `\\dump_caps` returns many lines of "Key:\tValue" and then an RPRT line, so
    this reads until the terminator rather than a fixed number of lines.

    Cached after the first success: the rig does not change under a running
    rigctld, and this is a lot of chatter to repeat on every /health call.
    """
    global _CAPS_CACHE
    if _CAPS_CACHE is not None:
        return _CAPS_CACHE

    wanted = {
        "Model name": "model_name",
        "Mfg name": "manufacturer",
        "Hamlib version": "hamlib_version",
        "Backend version": "backend_version",
        "Rig type": "rig_type",
        "Port type": "port_type",
        "Serial speed": "serial_speed",
    }
    info = {}
    try:
        with socket.create_connection((RIGCTLD_HOST, RIGCTLD_PORT), timeout=TIMEOUT) as sock:
            sock.settimeout(TIMEOUT)
            stream = sock.makefile("rwb")
            stream.write(b"\\dump_caps\n")
            stream.flush()
            for _ in range(200):  # generous cap; the real output is ~40 lines
                raw = stream.readline()
                if not raw:
                    break
                line = raw.decode("ascii", "replace").rstrip("\n")
                if line.startswith("RPRT"):
                    break
                if ":" in line:
                    key, _, value = line.partition(":")
                    key = key.strip()
                    if key in wanted:
                        info[wanted[key]] = value.strip()
    except (OSError, socket.timeout) as err:
        info["error"] = str(err)

    if info and "error" not in info:
        _CAPS_CACHE = info
    return info


_SUPPORTED_MODES = None


def supported_modes():
    """The rig's supported mode tokens, from `M ?`.

    Returns None when it cannot be determined. Callers MUST treat None as
    "unknown" and behave as before — a capability query that fails must never
    block a tune.

    Why this exists: `M <token> 0` with an unsupported token returns `RPRT 0` and
    the rig silently stays put. Without this check the user gets a failure that
    names the symptom, not the cause.
    """
    global _SUPPORTED_MODES
    if _SUPPORTED_MODES is not None:
        return _SUPPORTED_MODES
    try:
        reply = check_reply(rigctld_send(["M ?"])[0], "get_modes")
    except (OSError, RigctldError):
        return None
    modes = reply.split()
    if not modes:
        return None
    _SUPPORTED_MODES = modes
    return modes


def mode_supported(tok):
    """(supported, known). known=False means "could not determine"."""
    modes = supported_modes()
    if modes is None:
        return True, False
    return any(m.upper() == tok.upper() for m in modes), True


def supported_funcs():
    """The rig's supported function tokens, from `u ?`.

    Same three-valued convention as supported_modes: None means "unknown", and a
    capability query that fails must never block a tune.
    """
    global _SUPPORTED_FUNCS
    if _SUPPORTED_FUNCS is not None:
        return _SUPPORTED_FUNCS
    try:
        reply = check_reply(rigctld_send(["u ?"])[0], "get_funcs")
    except (OSError, RigctldError):
        return None
    funcs = reply.split()
    if not funcs:
        return None
    _SUPPORTED_FUNCS = funcs
    return funcs


def func_supported(tok):
    """(supported, known). known=False means "could not determine"."""
    funcs = supported_funcs()
    if funcs is None:
        return True, False
    return any(f.upper() == tok.upper() for f in funcs), True


def xit_supported():
    """The three-valued XIT answer as one word. "unknown" is reported as itself:
    `u ?` failing must not be presented as "this rig cannot do XIT" — those lead to
    opposite decisions.
    """
    ok, known = func_supported("XIT")
    if not known:
        return "unknown"
    return "yes" if ok else "no"


def power_state():
    """Return (state, label). \\get_powerstat is allowed even when powered off."""
    try:
        reply = check_reply(rigctld_send([r"\get_powerstat"])[0], "get_powerstat")
    except (OSError, RigctldError) as err:
        return None, str(err)
    label = {"0": "off", "1": "on", "2": "standby", "4": "operate"}.get(reply, f"unknown({reply})")
    return reply, label


def is_cw_mode(tok):
    """True for the Hamlib CW mode tokens. CWR included — CW reversed is still CW."""
    return (tok or "").strip().upper() in ("CW", "CWR")


def read_xit():
    """(offset, enabled, error) from `z` and `u XIT`.

    NOTE: `z` returns the offset even when XIT is switched off — the offset and the
    on/off flag are two separate things on the rig, and both have to be read to know
    the truth. The flag comes from `u XIT`, not from `z` returning zero.
    """
    try:
        replies = rigctld_send(["z", "u XIT"])
    except OSError as err:
        return None, None, str(err)
    if len(replies) < 2:
        return None, None, "short reply from rigctld"
    offset = enabled = None
    if not replies[0].startswith("RPRT"):
        try:
            offset = int(replies[0].strip())
        except ValueError:
            offset = None
    if not replies[1].startswith("RPRT"):
        enabled = replies[1].strip() != "0"
    if offset is None and enabled is None:
        return None, None, "could not read XIT state"
    return offset, enabled, None


def verify_xit(want_on, want_offset):
    """Compare the rig's XIT state with what was asked for.

    Three outcomes, and the caller must tell them apart:
        ""                      matches what was asked for
        "asked XIT …, rig …"    a real mismatch
        "unverified: …"         could not read it back — NOT a mismatch

    The third is distinct on purpose: a rig that does not answer `z`/`u XIT` has not
    failed, and saying it did would invent a fault out of a missing answer.

    want_offset is only compared when want_on is true, because switching XIT off
    deliberately leaves the offset alone.
    """
    offset, enabled, err = read_xit()
    if err:
        return f"unverified: could not read XIT back ({err})"
    if enabled is None:
        return "unverified: could not read the XIT on/off state back"
    if enabled != want_on:
        return f"asked XIT {'on' if want_on else 'off'}, rig reports {'on' if enabled else 'off'}"
    if want_on and offset is not None and offset != want_offset:
        return f"asked XIT {want_offset:+d} Hz, rig reports {offset:+d} Hz"
    return ""


def do_xit(rig_mode):
    """Apply the CW transmitter offset, or switch it off. Returns (label, steps).

    THE RULE (operator, 2026-12-06): the offset is sent only when the feature is
    enabled and the rig has just landed in a CW mode; on any other mode XIT is
    switched off.

    The decision is made from the mode the RIG reports, not the mode asked for.
    That is deliberate: a frequency-only tune (an FT8 spot with WSJT-X owning the
    rig) leaves the mode untouched, so the request says nothing about whether this
    is a CW contact — the read-back does.

    TWO WRITES, because on this rig the offset and the on/off flag are separate:
        Z <hz>    the offset itself, signed.  `Z 0` clears it.
        U XIT 1   activate it.  `U XIT 0` deactivates it, offset untouched.

    ORDER IS LOAD-BEARING, verified on the rig 2026-12-06: `F <hz>` resets the
    clarifier offset to zero on the FTDX-10 (`Z 250` then `F ...` reads back as
    `z 0`), so `Z` has to come after the frequency change or it is discarded.
    do_tune() sends F, M, then calls this.

    Setting an offset does NOT enable XIT by itself — Hamlib's documentation says
    so for set_xit, and the FTDX-10 needs the TX clarifier flag set separately
    (`XT1;`). Sending only the offset would look like it worked and would transmit
    on the dial frequency.
    """
    if CW_XIT_OFFSET == 0:
        return "", []  # feature off — the rig's XIT is not touched at all

    if not is_cw_mode(rig_mode):
        # Any other mode: XIT off.
        #
        # NOTE: this does NOT preserve the offset, despite what an earlier version of
        # this function claimed. `U XIT 0` does leave the offset alone — verified on
        # the FTDX-10 — but the `F` earlier in the tune resets the clarifier to
        # zero, so the offset is already gone by the time this runs. The claim was
        # true of a command sequence that never happens.
        #
        # Not a defect: the next CW tune sets the offset again from the bridge's
        # config. But it must not be described as a feature.
        if DRY_RUN:
            return "off (not CW)", [{"command": "U XIT 0", "result": "dry run — not sent"}]
        try:
            replies = rigctld_send(["U XIT 0"])
        except OSError as err:
            return f"could not switch XIT off: {err}", [{"command": "U XIT 0", "error": str(err)}]
        entry = {"command": "U XIT 0"}
        if replies:
            entry["result"] = replies[0]
            try:
                check_reply(replies[0], "U XIT 0")
            except RigctldError as err:
                entry["error"] = str(err)
        if entry.get("error"):
            return f"could not switch XIT off: {entry['error']}", [entry]
        why = verify_xit(False, 0)
        if why:
            return f"off (not CW), but {why}", [entry]
        return "off (not CW)", [entry]

    offset = max(-MAX_XIT_HZ, min(MAX_XIT_HZ, CW_XIT_OFFSET))
    commands = [f"Z {offset}", "U XIT 1"]
    if DRY_RUN:
        return (
            f"on, {offset:+d} Hz (dry run)",
            [{"command": c, "result": "dry run — not sent"} for c in commands],
        )

    try:
        replies = rigctld_send(commands)
    except OSError as err:
        return f"could not set XIT: {err}", [{"command": commands[0], "error": str(err)}]

    steps = []
    bad = None
    for cmd, reply in zip(commands, replies):
        entry = {"command": cmd, "result": reply}
        try:
            check_reply(reply, cmd)
        except RigctldError as err:
            entry["error"] = str(err)
            bad = bad or entry["error"]
        steps.append(entry)
    if bad:
        return f"could not set XIT: {bad}", steps
    why = verify_xit(True, offset)
    if why:
        return f"on, {offset:+d} Hz, but {why}", steps
    return f"on, {offset:+d} Hz", steps


def do_tune(hz, mode):
    """F then M — a spot is frequency AND mode, and both must be set.

    Frequency first: matches how a rig is retuned by hand, and avoids a moment
    in a data mode on the old frequency.

    MODE IS OPTIONAL. When `mode` is None or empty, only the frequency is set and
    the rig's mode is left alone. That is what the extension sends for an FT8/FT4
    spot when the operator has said another program (WSJT-X) owns the rig — two
    clients both setting mode is a conflict, and retuning alone is still useful.

    PASSBAND IS `0`, DELIBERATELY. Hamlib maps the passband token to a rig
    command, and the two useful values are not interchangeable:

      `0`  RIG_PASSBAND_NORMAL   -> `SH0000;` on the FTDX-10 = select the
                                  default filter width for the new mode.
      `-1` RIG_PASSBAND_NOCHANGE -> nothing at all; newcat_set_mode returns
                                  before set_rx_bandwidth.

    `0` is the chosen behaviour (operator, 2026-12-05): tuning to a spot sets
    the rig up for that spot, and a sensible default width for the mode is part
    of that. Change the token to `-1` if preserving the operator's own width is
    ever preferred instead.

    IMPORTANT: rigctld answers `RPRT 0` for an unrecognised mode token and the
    rig silently stays where it was. Verified against the FTDX-10 on 2026-12-05:
    `M NOPE 0` -> `RPRT 0`, mode unchanged. So success is NOT taken on trust —
    both frequency and mode are read back and compared.
    """
    steps = []

    if DRY_RUN:
        steps.append({"command": f"F {hz}", "result": "dry run — not sent"})
        steps.append({"command": f"M {mode} 0", "result": "dry run — not sent"})
        result = {"ok": True, "dry_run": True, "steps": steps}
        # No read-back in a dry run, so the rig's mode is not knowable. Use the
        # requested mode when there is one, and say so when there is not, rather
        # than pretending to know what the rig would have reported.
        if CW_XIT_OFFSET:
            if not mode:
                result["xit"] = (
                    "not decided — dry run, and no mode was requested "
                    "(the real run decides from the mode the rig reports)"
                )
            else:
                label, xit_steps = do_xit(mode)
                result["xit"] = label
                steps.extend(xit_steps)
        return result

    # Power check first, so "radio is off" is reported as itself.
    _, label = power_state()
    if label != "on":
        return {"ok": False, "error": f"radio is {label}", "steps": steps}

    # Capability check BEFORE anything is sent. `M <token> 0` with a token the rig
    # does not know returns RPRT 0 and silently does nothing — catch it here,
    # where the cause is knowable, rather than at the read-back where only the
    # symptom is. Nothing is transmitted and the rig is not touched.
    if mode:
        ok, known = mode_supported(mode)
        if known and not ok:
            return {
                "ok": False,
                "mode_unsupported": True,
                "supported_modes": supported_modes(),
                "error": (
                    f'this rig does not support mode "{mode}" — nothing was sent '
                    f"(supported: {' '.join(supported_modes() or [])})"
                ),
                "steps": steps,
            }

    commands = [f"F {hz}"]
    if mode:
        # 0 = RIG_PASSBAND_NORMAL: also select the default filter width for the
        # mode. That is intended — see the docstring.
        commands.append(f"M {mode} 0")

    try:
        replies = rigctld_send(commands)
    except OSError as err:
        return {"ok": False, "error": f"cannot reach rigctld at {RIGCTLD_HOST}:{RIGCTLD_PORT}: {err}"}

    for cmd, reply in zip(commands, replies):
        entry = {"command": cmd, "result": reply}
        if reply.startswith("RPRT "):
            try:
                code = int(reply.split()[1])
            except (IndexError, ValueError):
                code = None
            if code != 0:
                entry["error"] = HAMLIB_ERRORS.get(code, f"hamlib error {code}")
        steps.append(entry)

    # --- read back and verify, because RPRT 0 is not proof ---
    actual = do_get()
    verified = {"read_back": actual}
    ok = True

    if actual.get("ok"):
        if actual.get("hz") != hz:
            ok = False
            verified["frequency"] = f"asked {hz} Hz, rig reports {actual.get('hz')} Hz"
        # Only verify the mode if we asked for one. With mode omitted the rig's
        # mode is deliberately untouched, so there is nothing to compare.
        if mode:
            got = (actual.get("mode") or "").upper()
            if got != mode.upper():
                ok = False
                verified["mode"] = f"asked {mode}, rig reports {actual.get('mode') or 'unknown'}"
        else:
            verified["mode"] = "not requested — left as-is"
    else:
        # Could not read back. Say so rather than assuming it worked.
        verified["note"] = f"could not read back: {actual.get('error')}"
        ok = False

    result = {"ok": ok, "steps": steps, **verified}
    if not ok:
        done = [s["command"] for s in steps if s.get("result") == "RPRT 0"]
        if done:
            result["partial"] = f"commands accepted: {', '.join(done)}"

    # --- CW XIT, decided from the mode the RIG reports ---
    #
    # After the read-back, not before: the read-back is what makes the decision
    # safe. A frequency-only tune leaves the mode untouched, so only the rig can
    # say whether this landed in CW.
    if CW_XIT_OFFSET:
        xit_mode = actual.get("mode") if actual.get("ok") else mode
        label, xit_steps = do_xit(xit_mode)
        result["xit"] = label
        steps.extend(xit_steps)
        # A failed XIT write does not fail the tune: frequency and mode are right,
        # and calling the whole thing failed would send the operator back to a
        # button that would do the same thing again. It is surfaced in its own
        # field — and it matters, because a stale XIT means transmitting off the
        # frequency shown on the dial.
        if label.startswith("could not") or ", but " in label:
            note = result.get("note", "")
            result["note"] = (note + "; " if note else "") + f"tune succeeded but XIT did not: {label}"
    return result


def do_get():
    _, label = power_state()
    if label != "on":
        return {"ok": False, "error": f"radio is {label}"}
    try:
        # NOTE: `m` returns TWO lines — mode then passband. Reading one line
        # leaves the passband in the buffer, so read it explicitly.
        with socket.create_connection((RIGCTLD_HOST, RIGCTLD_PORT), timeout=TIMEOUT) as sock:
            sock.settimeout(TIMEOUT)
            stream = sock.makefile("rwb")

            stream.write(b"f\n")
            stream.flush()
            freq = stream.readline().decode("ascii", "replace").strip()

            stream.write(b"m\n")
            stream.flush()
            mode = stream.readline().decode("ascii", "replace").strip()
            passband = stream.readline().decode("ascii", "replace").strip()

        if mode.startswith("RPRT"):
            return {"ok": False, "error": f"get_mode: {mode}"}
        return {
            "ok": True,
            "hz": int(freq) if freq.isdigit() else None,
            "mode": mode or None,
            "passband": int(passband) if passband.lstrip("-").isdigit() else None,
        }
    except (OSError, ValueError) as err:
        return {"ok": False, "error": str(err)}


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    server_version = "pota-bridge/0.1"

    def _send(self, code, payload):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, code, text):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path == "/health":
            state, label = power_state()
            self._send(200, {
                "ok": True,
                "bridge": "up",
                "bridge_version": BRIDGE_VERSION,
                "rigctld": f"{RIGCTLD_HOST}:{RIGCTLD_PORT}",
                "rig_power": label,
                "dry_run": DRY_RUN,
                "rig": dump_caps(),
                # The rig's own mode list, from `M ?`. The extension uses this to
                # grey out a Tune button for a mode this rig cannot do, instead of
                # sending a command that would silently do nothing.
                "supported_modes": supported_modes() or [],
                # The CW transmitter offset. 0 means the feature is off. The
                # extension shows this so an operator can see that a tune will
                # move XIT, rather than discovering it from a signal report.
                "cw_xit": {
                    "offset_hz": CW_XIT_OFFSET,
                    "enabled": CW_XIT_OFFSET != 0,
                    "max_hz": MAX_XIT_HZ,
                    "supported": xit_supported(),
                    "available": True,
                },
            })
        elif self.path == "/get":
            self._send(200, do_get())
        elif self.path in ("/", "/index.html", "/api/config"):
            # This bridge has NO settings page. The Go bridge serves one at `/`,
            # and the extension's "Bridge settings…" link opens the bridge URL
            # root — so a user running this reference implementation used to get a
            # raw `{"error": "unknown path"}` in a new tab, which says what went
            # wrong without saying why or what to do about it.
            #
            # The honest answer: this implementation is configured entirely by
            # command-line flags and has no settings file to edit, so there is no
            # page to serve. Say that, and say what to do instead.
            self._send_html(404, NO_SETTINGS_PAGE)
        else:
            self._send(404, {
                "ok": False,
                "error": "unknown path",
                "paths": ["/health", "/get", "/tune"],
                "note": "this is the reference bridge; it has no settings page "
                        "(GET / explains)",
            })

    def do_POST(self):
        if self.path != "/tune":
            self._send(404, {"ok": False, "error": "unknown path"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, TypeError) as err:
            self._send(400, {"ok": False, "error": f"bad JSON: {err}"})
            return

        hz = body.get("hz")
        mode = body.get("mode")
        if not isinstance(hz, int) or hz <= 0:
            self._send(400, {"ok": False, "error": "hz must be a positive integer (Hz)"})
            return
        # mode may be absent or empty: set the frequency and leave the mode alone.
        if mode is not None and not isinstance(mode, str):
            self._send(400, {"ok": False, "error": "mode must be a string or omitted"})
            return
        if isinstance(mode, str) and not mode.strip():
            mode = None

        summary = f"tune {body.get('callsign','?')} {hz} Hz {mode or ''}".strip()
        log(f"REQUEST {summary}  band={body.get('band')!r} ref={body.get('ref')!r}")

        result = do_tune(hz, mode)

        # The line that settles "it went slightly off": what was asked for, and
        # what the rig actually says afterwards.
        back = result.get("read_back") or {}
        log(
            f"RESULT  asked={hz} {mode or ''}  "
            f"rig={back.get('hz')} {back.get('mode')}  ok={result.get('ok')}"
        )
        if not result.get("ok"):
            for key in ("frequency", "mode", "error", "note"):
                if result.get(key):
                    log(f"  WHY {key}: {result[key]}")

        self._send(200 if result.get("ok") else 502, result)

    def log_message(self, fmt, *args):
        # Quieter: no per-request line noise, we log the useful part ourselves.
        pass


def main():
    global RIGCTLD_HOST, RIGCTLD_PORT, DRY_RUN, CW_XIT_OFFSET

    p = argparse.ArgumentParser(description="HTTP -> rigctld bridge for POTA Spot Helper")
    p.add_argument("--host", default="127.0.0.1", help="bind address (default 127.0.0.1)")
    p.add_argument("--port", type=int, default=8730, help="HTTP port (default 8730)")
    p.add_argument("--rigctld", default="127.0.0.1:4532", help="rigctld host:port")
    p.add_argument("--dry-run", action="store_true", help="log commands, never send them")
    p.add_argument(
        "--cw-xit",
        type=int,
        default=0,
        metavar="HZ",
        help=f"CW XIT offset in Hz, applied on a CW tune and cleared otherwise "
             f"(0 = off, max \u00b1{MAX_XIT_HZ})",
    )
    args = p.parse_args()

    RIGCTLD_HOST, _, port = args.rigctld.partition(":")
    RIGCTLD_PORT = int(port or 4532)
    DRY_RUN = args.dry_run
    if not -MAX_XIT_HZ <= args.cw_xit <= MAX_XIT_HZ:
        p.error(f"--cw-xit {args.cw_xit} is outside \u00b1{MAX_XIT_HZ} Hz (the FTDX-10 clarifier range)")
    CW_XIT_OFFSET = args.cw_xit

    print(f"pota-bridge listening on http://{args.host}:{args.port}")
    print(f"  rigctld at {RIGCTLD_HOST}:{RIGCTLD_PORT}")
    print(f"  dry run: {'ON — nothing will move' if DRY_RUN else 'off'}")
    if CW_XIT_OFFSET:
        print(f"  CW XIT: {CW_XIT_OFFSET:+d} Hz on a CW tune, off on any other mode")
    else:
        print("  CW XIT: off (the rig's transmitter offset is not touched)")
    print(f"  logging to {LOG_PATH}")

    state, label = power_state()
    if state is None:
        print(f"  WARNING: {label}")
    else:
        print(f"  rig power: {label}")
    print()

    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nstopped")
