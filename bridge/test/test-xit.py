#!/usr/bin/env python3
"""Exercise the bridge's CW XIT logic against a stand-in rigctld.

Runs the SHIPPED bridge against `fakectl.py` and checks the commands that come
out, plus the rig state they leave behind. No radio, no rigctld.

Covered:

  1. CW spot                  -> XIT on, offset applied
  2. non-CW spot              -> XIT off, offset untouched
  3. frequency-only, rig CW   -> XIT on   (decided from the read-back)
  4. frequency-only, rig USB  -> XIT off  (decided from the read-back)
  5. negative offset
  6. feature off (0)          -> the rig's XIT is never touched
  7. an out-of-range offset is refused, not clamped
  8. the config UI: save, range refusal, applied without a restart
  9. the AC Log path says XIT is unavailable and leaves the rig alone

NOT covered: the rig itself. `fakectl.py` answers the way the FTDX-10 backend is
documented to, so "the offset is applied" is verified only as far as the command
being sent and read back. A real tune with the radio on is the last step, and it
is not this script.

Usage:

    cd bridge/go && go build -o ../test/pota-bridge-test .
    cd ../test && ./test-xit.py

    BRIDGE=../pota-bridge.py ./test-xit.py   # against the reference bridge
"""
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
# Default to the Go bridge built into the repo. Override with BRIDGE=… to run the
# same checks against the Python reference bridge — the two are one API.
BRIDGE = os.environ.get("BRIDGE", os.path.join(HERE, "pota-bridge-test"))
# The reference bridge, for the check that its root explains itself instead of
# returning the raw "unknown path" JSON the bug report was about.
PY_BRIDGE = os.path.join(HERE, "..", "pota-bridge.py")
STATE = os.path.join(HERE, "state.json")
CFG = os.path.join(HERE, "cfg")
procs = []


def start(cw_xit=None, fresh_cfg=True):
    stop()
    if fresh_cfg:
        # The config file persists between runs, and test 9 leaves rig_control
        # set to aclog — which silently changes what every later test exercises.
        subprocess.run(["rm", "-rf", CFG], check=False)
    subprocess.run(["mkdir", "-p", CFG], check=False)
    p = subprocess.Popen([sys.executable, os.path.join(HERE, "fakectl.py")],
                         cwd=HERE, stdout=open(os.path.join(HERE, "fakectl.log"), "w"),
                         stderr=subprocess.STDOUT, start_new_session=True)
    procs.append(p)
    time.sleep(0.6)
    args = [BRIDGE, "-addr", "127.0.0.1:8799", "-rigctld", "127.0.0.1:4599", "-log", "-"]
    if cw_xit is not None:
        args += ["-cw-xit", str(cw_xit)]
    # The Python reference bridge takes the same settings under different flag
    # names (--host/--port, and no -log). Translating here keeps one test suite
    # covering both implementations, which is the point of having two.
    if BRIDGE.endswith(".py"):
        args = [BRIDGE, "--host", "127.0.0.1", "--port", "8799",
                "--rigctld", "127.0.0.1:4599"]
        if cw_xit is not None:
            args += ["--cw-xit", str(cw_xit)]
    env = dict(os.environ, XDG_CONFIG_HOME=CFG)
    b = subprocess.Popen(args, cwd=HERE, env=env,
                         stdout=open(os.path.join(HERE, "bridge.log"), "w"),
                         stderr=subprocess.STDOUT, start_new_session=True)
    procs.append(b)
    time.sleep(1.0)
    return b


def stop():
    for p in procs:
        try:
            os.killpg(os.getpgid(p.pid), signal.SIGTERM)
        except Exception:
            pass
    procs.clear()
    time.sleep(0.4)


def set_state(mode, hz, offset=0, on=0, power="1"):
    with open(STATE, "w") as f:
        json.dump({"power": power, "mode": mode, "hz": hz,
                   "xit_offset": offset, "xit_on": on}, f)


def rig_state():
    with open(STATE) as f:
        return json.load(f)


def tune(hz, mode=None):
    body = {"hz": hz}
    if mode:
        body["mode"] = mode
    req = urllib.request.Request("http://127.0.0.1:8799/tune",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return json.load(e)


def post_config(body):
    req = urllib.request.Request("http://127.0.0.1:8799/api/config",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def get_config():
    with urllib.request.urlopen("http://127.0.0.1:8799/api/config", timeout=5) as r:
        return json.load(r)


def health():
    with urllib.request.urlopen("http://127.0.0.1:8799/health", timeout=5) as r:
        return json.load(r)


fails = []


def check(name, cond, detail=""):
    print(("  PASS  " if cond else "  FAIL  ") + name + ("   " + detail if detail else ""))
    if not cond:
        fails.append(name)


def main():
    print("=== 1. offset +250, CW spot ===")
    start(cw_xit=250)
    set_state("USB", 7074000)
    r = tune(14060000, "CW")
    check("tune ok", r["ok"])
    check("XIT reported on +250", r["xit"] == "on, +250 Hz", repr(r["xit"]))
    check("Z 250 sent", any(s["command"] == "Z 250" for s in r["steps"]))
    check("U XIT 1 sent", any(s["command"] == "U XIT 1" for s in r["steps"]))
    check("rig has offset 250", rig_state()["xit_offset"] == 250)
    check("rig has XIT on", rig_state()["xit_on"] == 1)

    print("=== 2. offset +250, SSB spot ===")
    r = tune(7177000, "LSB")
    check("tune ok", r["ok"])
    check("XIT reported off", r["xit"] == "off (not CW)", repr(r["xit"]))
    check("no Z sent", not any(s["command"].startswith("Z ") for s in r["steps"]))
    check("U XIT 0 sent", any(s["command"] == "U XIT 0" for s in r["steps"]))
    check("rig XIT off", rig_state()["xit_on"] == 0)
    # NOT "the offset is preserved". An earlier version of this test asserted the
    # offset stayed at 250 across a non-CW tune, because `U XIT 0` does leave the
    # offset alone. It does — but the `F` in the tune resets it first, verified on
    # the real rig. Asserting the wrong thing here would have hidden the difference
    # between what the docs claimed and what the radio does.
    check("offset reset by the frequency change", rig_state()["xit_offset"] == 0,
          str(rig_state()))

    print("=== 3. frequency-only tune, rig already CW ===")
    set_state("CW", 14060000, offset=250, on=1)
    r = tune(14063000)
    check("XIT on from read-back", r["xit"] == "on, +250 Hz", repr(r["xit"]))
    check("U XIT 1 sent", any(s["command"] == "U XIT 1" for s in r["steps"]))

    print("=== 4. frequency-only tune, rig in USB ===")
    set_state("USB", 7074000, offset=250, on=1)
    r = tune(7076000)
    check("XIT off from read-back", r["xit"] == "off (not CW)", repr(r["xit"]))
    check("U XIT 0 sent", any(s["command"] == "U XIT 0" for s in r["steps"]))

    print("=== 5. negative offset -250, CW spot ===")
    stop()
    start(cw_xit=-250)
    set_state("USB", 7074000)
    r = tune(14060000, "CW")
    check("XIT reported on -250", r["xit"] == "on, -250 Hz", repr(r["xit"]))
    check("Z -250 sent", any(s["command"] == "Z -250" for s in r["steps"]))
    check("rig has offset -250", rig_state()["xit_offset"] == -250)

    print("=== 6. feature off (0) ===")
    stop()
    start(cw_xit=0)
    set_state("USB", 7074000, offset=250, on=1)
    r = tune(14060000, "CW")
    check("no xit field at all", "xit" not in r, repr(r.get("xit")))
    check("no Z sent", not any(s["command"].startswith("Z ") for s in r["steps"]))
    check("no U XIT sent", not any(s["command"].startswith("U XIT") for s in r["steps"]))
    check("rig XIT untouched (still on)", rig_state()["xit_on"] == 1)

    print("=== 7. flag out of range is refused ===")
    stop()
    flag = "--cw-xit" if BRIDGE.endswith(".py") else "-cw-xit"
    p = subprocess.run([BRIDGE, flag, "12000"], capture_output=True, text=True)
    check("non-zero exit", p.returncode != 0)
    check("says why", "outside" in (p.stdout + p.stderr), (p.stdout + p.stderr).strip()[-120:])

    if BRIDGE.endswith(".py"):
        # The Python bridge is the REFERENCE implementation of the rig conversation:
        # same endpoints, same commands, same behaviour. It has no settings file and
        # no config UI — that was added in 0.3.0 for the Go bridge only, and the
        # reference was deliberately left as it was. So the UI checks below are
        # skipped rather than failed.
        print("=== 8-9. config UI: SKIPPED (the reference bridge has no config UI) ===")
        return finish()

    print("=== 8. config UI: save, refuse, apply without restart ===")
    start(fresh_cfg=True)
    st, out = post_config({"rig_control": "rigctld", "rigctld": "127.0.0.1:4599",
                           "http_addr": "127.0.0.1:8799", "cw_xit_offset": 250})
    check("save accepted", st == 200 and out.get("ok"))
    check("config echoes 250", out["config"].get("cw_xit_offset") == 250)
    with open(os.path.join(CFG, "pota-bridge", "config.json")) as f:
        on_disk = json.load(f)
    check("written to file", on_disk.get("cw_xit_offset") == 250)
    st, out = post_config({"cw_xit_offset": 12000})
    check("out of range refused", st == 400 and not out.get("ok"), str(out))
    st, out = post_config({"cw_xit_offset": -5000})
    check("negative in range accepted", st == 200 and out.get("ok"))
    h = health()
    check("health reports -5000", h["cw_xit"]["offset_hz"] == -5000, str(h["cw_xit"]))
    check("health says XIT supported yes", h["cw_xit"]["supported"] == "yes", str(h["cw_xit"]))
    set_state("USB", 7074000)
    r = tune(14060000, "CW")
    check("applied without restart", r["xit"] == "on, -5000 Hz", repr(r["xit"]))

    print("=== 9. AC Log path says XIT is unavailable ===")
    stop()
    start(cw_xit=250)
    # Start from a known rig state: the previous test left XIT on, and this check
    # is about whether the AC Log path touches it, not about what it was.
    set_state("CW", 14060000, offset=250, on=1)
    # Point the bridge at aclog for rig control, via the config file.
    post_config({"rig_control": "aclog", "aclog_addr": "127.0.0.1:1199",
                 "cw_xit_offset": 250})
    r = tune(14060000, "CW")
    check("note names AC Log", "AC Log" in r.get("note", ""), repr(r.get("note")))
    check("no Z sent on aclog", not any(s["command"].startswith("Z ") for s in r["steps"]))
    # Started ON deliberately: the AC Log path must leave the rig's XIT exactly as
    # it found it, rather than switching it off because it cannot decide the mode.
    check("rig XIT untouched on aclog", rig_state()["xit_on"] == 1, str(rig_state()))
    check("health says unavailable",
          health()["cw_xit"]["available"] is False, str(health()["cw_xit"]))

    print("=== 10. 'Bridge settings…' has somewhere to go ===")
    # The report: a user on the Python reference bridge clicked "Bridge settings…"
    # and got a raw {"error": "unknown path"} in a new tab. That bridge has no
    # settings page, and the link opened the bridge root unconditionally.
    #
    # The extension now checks the Content-Type at the root before opening a tab,
    # so what has to hold is: the root answers text/html on a bridge with a
    # settings page, and text/html (an explanation) on one without. A JSON 404 at
    # either is the bug, whatever the body says.
    stop()
    start(cw_xit=250)
    ct = root_content_type()
    check("Go bridge root serves HTML", "text/html" in ct, ct)
    check("Go bridge root is not the 'unknown path' JSON", "json" not in ct, ct)

    stop()
    p = subprocess.Popen([sys.executable, PY_BRIDGE, "--host", "127.0.0.1",
                          "--port", "8799", "--rigctld", "127.0.0.1:4599"],
                         cwd=HERE, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    procs.append(p)
    time.sleep(1.2)
    ct = root_content_type()
    check("Python bridge root serves HTML too", "text/html" in ct, ct)
    check("and says why in the page", "no settings page" in root_body().lower())
    check("/api/config explains rather than 404s JSON",
          "text/html" in content_type("/api/config"), content_type("/api/config"))

    print("=== 11. the command ORDER is load-bearing ===")
    # Found on the real rig: `F <hz>` resets the clarifier offset to zero, so `Z`
    # has to come AFTER `F` or it is silently discarded. A test that only checked
    # "Z was sent" would pass with the wrong order, so check the ORDER.
    stop()
    start(cw_xit=250)
    set_state("USB", 7074000)
    r = tune(14060000, "CW")
    cmds = [s["command"] for s in r["steps"]]
    check("Z sent after F", cmds.index("Z 250") > cmds.index("F 14060000"), str(cmds))
    check("U XIT after Z", cmds.index("U XIT 1") > cmds.index("Z 250"), str(cmds))
    check("offset survived to the rig", rig_state()["xit_offset"] == 250, str(rig_state()))
    check("and XIT is on", rig_state()["xit_on"] == 1)

    print()
    return finish()


def content_type(path="/"):
    try:
        with urllib.request.urlopen("http://127.0.0.1:8799" + path, timeout=5) as r:
            return r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        # A 404 is expected here; the HEADER is the thing under test.
        return e.headers.get("Content-Type", "")


def root_content_type():
    return content_type("/")


def root_body():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8799/", timeout=5) as r:
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.read().decode("utf-8", "replace")


def finish():
    print()
    if fails:
        print(f"{len(fails)} FAILED: " + "; ".join(fails))
        return 1
    print("all checks passed")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    finally:
        stop()
