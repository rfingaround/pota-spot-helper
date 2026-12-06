#!/usr/bin/env python3
"""A fake rigctld, so the bridge's CW XIT logic can be exercised without the rig.

It answers the handful of commands the bridge uses, records every command it was
sent, and lets the mode/power state be set from outside so the CW and non-CW paths
can both be driven.
"""
import json
import os
import socket
import threading

HOST, PORT = "127.0.0.1", 4599
# Beside this script, not in a fixed location: the test harness runs from the
# repo checkout and writes state.json next to it, and an absolute path meant the
# two halves of the test could silently read different files.
HERE = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(HERE, "state.json")
LOG_PATH = os.path.join(HERE, "commands.log")

state = {"power": "1", "mode": "CW", "hz": 7177000, "xit_offset": 0, "xit_on": 0}


def load_state():
    try:
        with open(STATE_PATH) as f:
            state.update(json.load(f))
    except (OSError, ValueError):
        pass


def log(cmd):
    with open(LOG_PATH, "a") as f:
        f.write(cmd + "\n")


def save_state():
    with open(STATE_PATH, "w") as f:
        json.dump(state, f)


def handle(conn):
    load_state()
    f = conn.makefile("rwb")
    while True:
        line = f.readline()
        if not line:
            break
        cmd = line.decode("ascii", "replace").strip()
        if not cmd:
            continue
        log(cmd)
        if cmd == r"\get_powerstat":
            reply = state["power"]
        elif cmd == r"\chk_vfo":
            reply = "CHKVFO 0"
        elif cmd == r"\dump_caps":
            f.write(b"Model name: FTDX-10 (fake)\nHamlib version: fake\nRPRT 0\n")
            f.flush()
            continue
        elif cmd == "f":
            reply = str(state["hz"])
        elif cmd == "m":
            f.write(f"{state['mode']}\n3000\n".encode())
            f.flush()
            continue
        elif cmd == "M ?":
            reply = "AM CW USB LSB RTTY FM CWR RTTYR PKTLSB PKTUSB FM-D FMN AMN PKTFMN"
        elif cmd == "u ?":
            reply = "TONE TSQL LOCK MON NB NR VOX FBKIN COMP ANF MN RIT XIT TUNER APF"
        elif cmd == "z":
            reply = str(state["xit_offset"])
        elif cmd == "u XIT":
            reply = str(state["xit_on"])
        elif cmd == "j":
            reply = "0"
        elif cmd == "v":
            reply = "VFOA"
        elif cmd.startswith("F "):
            state["hz"] = int(cmd.split()[1])
            save_state()
            reply = "RPRT 0"
        elif cmd.startswith("M "):
            parts = cmd.split()
            if parts[1] in ("AM", "CW", "USB", "LSB", "CWR", "RTTY", "RTTYR", "FM",
                            "PKTLSB", "PKTUSB", "FM-D", "FMN", "AMN", "PKTFMN"):
                state["mode"] = parts[1]
                save_state()
                reply = "RPRT 0"
            else:
                reply = "RPRT 0"  # the real rig's silent no-op
        elif cmd.startswith("Z "):
            state["xit_offset"] = int(cmd.split()[1])
            save_state()
            reply = "RPRT 0"
        elif cmd.startswith("U XIT "):
            state["xit_on"] = 1 if cmd.split()[2] == "1" else 0
            save_state()
            reply = "RPRT 0"
        else:
            reply = "RPRT -11"
        f.write((reply + "\n").encode())
        f.flush()


def main():
    for p in (LOG_PATH,):
        open(p, "w").close()
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((HOST, PORT))
    srv.listen(16)
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle, args=(conn,), daemon=True).start()


if __name__ == "__main__":
    main()
