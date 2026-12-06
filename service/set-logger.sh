#!/usr/bin/env bash
#
# set-logger.sh — change which logger the bridge sends QSOs to.
#
# WHY THIS EXISTS
#
# The bridge has no config file: the logger is set on its command line, and under
# systemd that command line lives in the unit file. So changing logger software
# meant editing a systemd unit and remembering `daemon-reload` — which is not a
# thing most operators have done, and forgetting the reload makes the edit look
# like it did nothing.
#
# This is the two-line operation wrapped up, with the reload included.
#
# Usage:
#   ./set-logger.sh                      # show what is set now
#   ./set-logger.sh n1mm                 # use the default port for that target
#   ./set-logger.sh log4om 127.0.0.1:2239
#   ./set-logger.sh off                  # turn QSO logging off
#
set -euo pipefail

UNIT="$HOME/.config/systemd/user/pota-bridge.service"
TARGET="${1:-}"
ADDR="${2:-}"

if [ ! -f "$UNIT" ]; then
  echo "no unit at $UNIT" >&2
  echo "  install the service first: service/install-service.sh" >&2
  exit 1
fi

show_current() {
  echo "current:"
  grep -E '^ExecStart=' "$UNIT" | sed 's/^/  /'
  if ! grep -q -- '-log-target' "$UNIT"; then
    echo "  (no -log-target — QSO logging is off)"
  fi
  echo
}

if [ -z "$TARGET" ]; then
  show_current
  echo "targets: n1mm (UDP 12060)  log4om (UDP, port required)  aclog (TCP 1100)"
  echo "usage:   $0 <target> [host:port]   |   $0 off"
  exit 0
fi

# Default ports, matching the bridge's own DefaultAddr.
case "$TARGET" in
  n1mm)  DEFAULT_ADDR="127.0.0.1:12060" ;;
  aclog) DEFAULT_ADDR="127.0.0.1:1100" ;;
  log4om)
    # No agreed default: Log4OM's inbound port is set by the operator.
    DEFAULT_ADDR=""
    ;;
  off)
    ;;
  *)
    echo "unknown target: $TARGET" >&2
    echo "  known: n1mm, log4om, aclog, off" >&2
    exit 1
    ;;
esac

if [ "$TARGET" = "off" ]; then
  ARGS=""
else
  ADDR="${ADDR:-$DEFAULT_ADDR}"
  if [ -z "$ADDR" ]; then
    echo "log4om needs a port — its inbound port is set in Log4OM itself." >&2
    echo "  $0 log4om 127.0.0.1:2239" >&2
    exit 1
  fi
  ARGS=" -log-target ${TARGET} -log-addr ${ADDR}"
fi

show_current

# Keep everything up to the binary path; replace the flags that follow it.
BIN="$(grep -E '^ExecStart=' "$UNIT" | sed -E 's/^ExecStart=([^ ]+).*/\1/')"
sed -i -E "s|^ExecStart=.*|ExecStart=${BIN}${ARGS}|" "$UNIT"

echo "now:"
grep -E '^ExecStart=' "$UNIT" | sed 's/^/  /'
echo

# The reload is the step that is easy to forget, so it is not optional here.
systemctl --user daemon-reload
systemctl --user restart pota-bridge
sleep 2

echo "state:"
systemctl --user is-active pota-bridge | sed 's/^/  /'
curl -sS --max-time 5 http://127.0.0.1:8730/health 2>/dev/null \
  | python3 -c 'import sys,json;d=json.load(sys.stdin);print("  logging:",json.dumps(d.get("logging",{})))' \
  2>/dev/null || echo "  (bridge not answering yet — check: systemctl --user status pota-bridge)"
