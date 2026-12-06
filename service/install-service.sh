#!/usr/bin/env bash
#
# install-service.sh — run the bridge at login (Linux, systemd --user).
#
# A USER unit, not a system one: no root needed, runs as you, and the bridge only
# speaks TCP to loopback. It never touches the serial device, so it needs no
# dialout group either.
#
# Usage:
#   ./install-service.sh                 # expects the bridge at ~/.local/bin/pota-bridge
#   ./install-service.sh /path/to/pota-bridge
#
set -euo pipefail

cd "$(dirname "$0")"

BRIDGE="${1:-$HOME/.local/bin/pota-bridge}"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="$UNIT_DIR/pota-bridge.service"

if [ ! -x "$BRIDGE" ]; then
  echo "FAIL: no executable bridge at $BRIDGE"
  echo
  echo "  Put the binary somewhere permanent first, for example:"
  echo "    mkdir -p ~/.local/bin"
  echo "    install -m 755 pota-bridge-linux-amd64 ~/.local/bin/pota-bridge"
  echo
  echo "  Then re-run this script, or pass the path as an argument."
  exit 1
fi

mkdir -p "$UNIT_DIR"

# ---------------------------------------------------------------------------
# Ask which logger, if any.
#
# The unit is where the logger is configured — there is no config file — so this
# is the only place a fresh install can get it right. Skipping it leaves logging
# off with nothing saying so, and changing it later means editing a systemd unit,
# which is not something most operators have done before.
# ---------------------------------------------------------------------------
LOG_ARGS=""
if [ -t 0 ] && [ -z "${LOG_TARGET:-}" ]; then
  echo
  echo "Which logger should QSOs go to? (Enter to skip)"
  echo
  echo "  1  N1MM Logger+        UDP 127.0.0.1:12060"
  echo "  2  Log4OM             UDP, you supply the port"
  echo "  3  N3FJP AC Log       TCP 127.0.0.1:1100"
  echo "  4  skip               logging off; the Log button still appears and says so"
  echo
  printf "  choice [1/2/3/4]: "
  read -r choice || choice=""
  case "$choice" in
    1) LOG_TARGET="n1mm";  LOG_ADDR="127.0.0.1:12060" ;;
    2) LOG_TARGET="log4om"
       printf "  Log4OM inbound port (as set in Log4OM): "
       read -r lp || lp=""
       LOG_ADDR="127.0.0.1:${lp:-2239}" ;;
    3) LOG_TARGET="aclog"; LOG_ADDR="127.0.0.1:1100" ;;
    *) LOG_TARGET="" ;;
  esac
fi

if [ -n "${LOG_TARGET:-}" ]; then
  LOG_ARGS=" -log-target ${LOG_TARGET} -log-addr ${LOG_ADDR}"
fi

# Write the unit with the real path and the logger choice, rather than relying on
# placeholders.
sed -e "s|^ExecStart=.*|ExecStart=${BRIDGE}${LOG_ARGS}|" pota-bridge.service > "$UNIT"

echo
echo "installed $UNIT"
echo "  ExecStart=${BRIDGE}${LOG_ARGS}"
if [ -z "$LOG_ARGS" ]; then
  echo "  QSO logging: off — the Log button appears but reports that no logger is set"
  echo "  To enable it later, edit the ExecStart line above and:"
  echo "    systemctl --user daemon-reload && systemctl --user restart pota-bridge"
fi
echo

systemctl --user daemon-reload
systemctl --user enable --now pota-bridge.service

echo
systemctl --user --no-pager status pota-bridge.service | head -12

echo
echo "Check it is listening:"
echo "    curl -sS http://127.0.0.1:8730/health"
echo
echo "NOTE — one thing that catches people out:"
echo "  A user unit stops when your last session ends unless lingering is on."
echo "  If you want it running when you are not logged in:"
echo "      sudo loginctl enable-linger \$USER"
echo
echo "Remove with:"
echo "    systemctl --user disable --now pota-bridge.service && rm $UNIT"
