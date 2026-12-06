#!/usr/bin/env python3
"""
receiver.py — a stand-in logger, for testing QSO logging without installing one.

WHY THIS EXISTS

POTA Spot Helper sends QSOs to external loggers, and none of the three formats
can be tested without something on the other end. Nobody involved runs N1MM,
Log4OM or AC Log, so this stands in for all three: it listens on the port the
real logger would, parses what arrives, and prints it in a readable form.

It is NOT a logger. It stores nothing, validates nothing, and forgets everything
when it exits. Its only job is to show you what the bridge sent.

WHAT IT PROVES, AND WHAT IT DOES NOT

  Proves   the bridge sends the right shape — right transport, right fields,
           right values, and a POTA reference where the logger expects one.
  Does NOT prove a real logger accepts it. That needs the real logger.

USAGE

    ./receiver.py --target n1mm     # UDP 12060, XML <contactinfo>
    ./receiver.py --target log4om   # UDP 2239,  a single ADIF record
    ./receiver.py --target aclog    # TCP 1100,  N3FJP <CMD> envelopes

Then point the bridge at it:

    pota-bridge -log-target n1mm -log-addr 127.0.0.1:12060

and click Log on a spot. Every QSO appears here, parsed.

--port overrides the default. --raw also dumps the bytes, for when the parse
fails and you want to see why.
"""

import argparse
import re
import socket
import sys
import threading
import time
import xml.etree.ElementTree as ET

DEFAULTS = {
    # target -> (transport, default port, description)
    "n1mm": ("udp", 12060, "N1MM XML <contactinfo>"),
    "log4om": ("udp", 2239, "Log4OM ADIF_MESSAGE"),
    "aclog": ("tcp", 1100, "N3FJP AC Log <CMD> envelopes"),
}

C = {
    "dim": "\033[2m",
    "bold": "\033[1m",
    "ok": "\033[32m",
    "warn": "\033[33m",
    "err": "\033[31m",
    "key": "\033[36m",
    "off": "\033[0m",
}


def colour(s, name, enabled):
    return f"{C[name]}{s}{C['off']}" if enabled else s


# ---------------------------------------------------------------------------
# Parsers
# ---------------------------------------------------------------------------


def parse_n1mm(data):
    """N1MM's <contactinfo> XML. Returns (label, fields)."""
    text = data.decode("utf-8", "replace").strip()
    root = ET.fromstring(text)
    fields = {}
    for child in root:
        fields[child.tag] = (child.text or "").strip()
    return root.tag, fields


def parse_adif(data):
    """One ADIF record: <TAG:len>value ... <EOR>."""
    text = data.decode("utf-8", "replace")
    fields = {}
    pos = 0
    while pos < len(text):
        m = re.match(r"\s*<([A-Za-z_]+):(\d+)(?::[A-Za-z])?>", text[pos:])
        if m:
            tag = m.group(1).upper()
            n = int(m.group(2))
            start = pos + m.end()
            fields[tag] = text[start : start + n]
            pos = start + n
            continue
        m = re.match(r"\s*<([A-Za-z_]+)>", text[pos:])
        if m:
            # A valueless tag, e.g. <EOR>
            fields[m.group(1).upper()] = ""
            pos += m.end()
            continue
        pos += 1
    return "ADIF", fields


def parse_aclog(data):
    """N3FJP's <CMD>…</CMD> envelopes. May be several in one read."""
    text = data.decode("utf-8", "replace")
    blocks = re.findall(r"(?is)<CMD>(.*?)</CMD>", text)
    if not blocks:
        return None, {}
    out = {}
    for i, b in enumerate(blocks):
        idm = re.match(r"\s*<([A-Za-z0-9_]+)>", b)
        cmd = idm.group(1).upper() if idm else f"block{i}"
        ctrl = re.search(r"(?is)<CONTROL>(.*?)</CONTROL>", b)
        val = re.search(r"(?is)<VALUE>(.*?)</VALUE>", b)
        if ctrl and val:
            out[ctrl.group(1)] = val.group(1)
        else:
            out[f"<{cmd}>"] = ""
    return "N3FJP", out


PARSERS = {"n1mm": parse_n1mm, "log4om": parse_adif, "aclog": parse_aclog}


# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------


def report(target, addr, nbytes, data, show_raw, colour_on):
    stamp = time.strftime("%H:%M:%S")
    head = colour(f"[{stamp}] {target} {nbytes} bytes from {addr}", "bold", colour_on)

    try:
        label, fields = PARSERS[target](data)
    except Exception as err:  # noqa: BLE001 — a parse failure is a finding, not a crash
        print(f"{head}  {colour('UNPARSEABLE', 'err', colour_on)}: {err}", flush=True)
        print("  " + data.decode("utf-8", "replace")[:400], flush=True)
        # The usual cause is not a bad payload but a bad pairing: the receiver was
        # started as one target and the bridge is configured as another. An XML
        # parser fed ADIF (or the reverse) fails with something that says nothing
        # about the actual mistake, so name it here.
        other = None
        for name, fn in PARSERS.items():
            if name == target:
                continue
            try:
                fn(data)
                other = name
                break
            except Exception:  # noqa: BLE001
                continue
        if other:
            print(
                f"  {colour('this looks like ' + other.upper() + ', not ' + target.upper(), 'warn', colour_on)}",
                flush=True,
            )
            print(
                f"  the bridge is configured for {target} but is sending {other}.",
                flush=True,
            )
            print(
                f"  restart this receiver: ./receiver.py --target {other}",
                flush=True,
            )
        return

    print(f"{head}  {colour(label, 'ok', colour_on)}", flush=True)

    # A POTA reference in the wrong place is the most likely silent mistake, so
    # call it out rather than leaving it for the reader to spot.
    ref = None
    for k in ("SIG_INFO", "comment", "comments"):
        v = fields.get(k, "")
        if re.search(r"\b[A-Z]{1,2}-\d{4,5}\b", v or ""):
            ref = re.search(r"\b([A-Z]{1,2}-\d{4,5})\b", v).group(1)
            break
    if ref:
        print(f"  {colour('POTA ref found', 'ok', colour_on)}: {ref}  (in {k})", flush=True)
    elif target == "n1mm":
        print(f"  {colour('no POTA reference', 'warn', colour_on)}", flush=True)

    width = max((len(k) for k in fields), default=0)
    for k in sorted(fields):
        v = fields[k]
        if v:
            print(f"  {colour(k.ljust(width), 'key', colour_on)}  {v}", flush=True)

    if show_raw:
        print(f"  {colour('raw:', 'dim', colour_on)} {data.decode('utf-8', 'replace')}", flush=True)


# ---------------------------------------------------------------------------
# Listeners
# ---------------------------------------------------------------------------


def serve_udp(port, target, show_raw, colour_on):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", port))
    print(f"  listening udp/127.0.0.1:{port}", flush=True)
    while True:
        data, addr = s.recvfrom(65535)
        report(target, f"{addr[0]}:{addr[1]}", len(data), data, show_raw, colour_on)


def handle_aclog(conn, target, show_raw, colour_on):
    with conn:
        # A real AC Log greets on connect. Do the same, so the bridge's
        # connection handling is exercised rather than assumed.
        conn.sendall(b"<CMD><APIVERSION><VALUE>2.2</VALUE></APIVERSION></CMD>\r\n")
        buf = b""
        while True:
            try:
                data = conn.recv(4096)
            except OSError:
                break
            if not data:
                break
            buf += data
            while b"\r\n" in buf:
                line, buf = buf.split(b"\r\n", 1)
                if line.strip():
                    report(target, "tcp", len(line), line, show_raw, colour_on)


def serve_tcp(port, target, show_raw, colour_on):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", port))
    s.listen(5)
    print(f"  listening tcp/127.0.0.1:{port}", flush=True)
    while True:
        conn, _ = s.accept()
        threading.Thread(
            target=handle_aclog, args=(conn, target, show_raw, colour_on), daemon=True
        ).start()


# ---------------------------------------------------------------------------


def bridge_log_target(url="http://127.0.0.1:8730/health", timeout=2.0):
    """Ask the bridge which logger it is configured for, or None if unreachable.

    Best-effort on purpose: a receiver that refuses to start because the bridge is
    down would be useless for testing the bridge being down.
    """
    import json
    import urllib.request

    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            cfg = json.load(r).get("logging", {})
        return cfg.get("target") or None
    except Exception:  # noqa: BLE001
        return None


def main():
    ap = argparse.ArgumentParser(
        description="A stand-in logger: shows what POTA Spot Helper sends.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument(
        "--target",
        choices=sorted(DEFAULTS),
        default=None,
        help="which logger format to pretend to be. Default: whatever the bridge "
        "is configured for, read from its /health — because a mismatch between "
        "this and the bridge produces an unparseable payload that looks like a "
        "format bug. Falls back to n1mm if the bridge cannot be reached.",
    )
    ap.add_argument("--port", type=int, help="override the default port")
    ap.add_argument("--raw", action="store_true", help="also dump the raw bytes")
    ap.add_argument("--no-colour", action="store_true", help="plain output")
    a = ap.parse_args()

    colour_on = not a.no_colour and sys.stdout.isatty()

    # Ask the bridge what it is set to, so the two cannot disagree by accident.
    target = a.target
    from_bridge = False
    if target is None:
        target = bridge_log_target()
        from_bridge = target is not None
        if target is None:
            target = "n1mm"

    if target not in DEFAULTS:
        print(f"  the bridge is set to {target!r}, which this receiver does not know.")
        print(f"  known targets: {', '.join(sorted(DEFAULTS))}")
        return

    transport, default_port, desc = DEFAULTS[target]
    port = a.port or default_port

    print()
    print(f"  stand-in logger: {colour(desc, 'bold', colour_on)}")
    print(f"  this is not a logger — it stores nothing and forgets everything on exit")
    print()
    if from_bridge:
        print(f"  target taken from the bridge's own config: {colour(target, 'ok', colour_on)}")
    else:
        print(f"  target {colour(target, 'warn', colour_on)} (not read from the bridge)")
    print(f"  if you change the bridge's logger, restart this with --target")
    print()
    print()

    try:
        if transport == "udp":
            serve_udp(port, target, a.raw, colour_on)
        else:
            serve_tcp(port, target, a.raw, colour_on)
    except KeyboardInterrupt:
        print("\n  stopped.", flush=True)


if __name__ == "__main__":
    main()
