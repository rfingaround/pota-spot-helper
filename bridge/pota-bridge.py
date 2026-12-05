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
LOG_PATH = os.path.expanduser("~/.pota-bridge.log")
# Must match buildVersion in the Go bridge. The two are one API and report the
# same version, so a bug report says which bridge regardless of implementation.
BRIDGE_VERSION = "1.0"
_CAPS_CACHE = None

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


def power_state():
    """Return (state, label). \\get_powerstat is allowed even when powered off."""
    try:
        reply = check_reply(rigctld_send([r"\get_powerstat"])[0], "get_powerstat")
    except (OSError, RigctldError) as err:
        return None, str(err)
    label = {"0": "off", "1": "on", "2": "standby", "4": "operate"}.get(reply, f"unknown({reply})")
    return reply, label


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
        return {"ok": True, "dry_run": True, "steps": steps}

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
            })
        elif self.path == "/get":
            self._send(200, do_get())
        else:
            self._send(404, {"ok": False, "error": "unknown path", "paths": ["/health", "/get", "/tune"]})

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
    global RIGCTLD_HOST, RIGCTLD_PORT, DRY_RUN

    p = argparse.ArgumentParser(description="HTTP -> rigctld bridge for POTA Spot Helper")
    p.add_argument("--host", default="127.0.0.1", help="bind address (default 127.0.0.1)")
    p.add_argument("--port", type=int, default=8730, help="HTTP port (default 8730)")
    p.add_argument("--rigctld", default="127.0.0.1:4532", help="rigctld host:port")
    p.add_argument("--dry-run", action="store_true", help="log commands, never send them")
    args = p.parse_args()

    RIGCTLD_HOST, _, port = args.rigctld.partition(":")
    RIGCTLD_PORT = int(port or 4532)
    DRY_RUN = args.dry_run

    print(f"pota-bridge listening on http://{args.host}:{args.port}")
    print(f"  rigctld at {RIGCTLD_HOST}:{RIGCTLD_PORT}")
    print(f"  dry run: {'ON — nothing will move' if DRY_RUN else 'off'}")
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
