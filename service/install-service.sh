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

# Write the unit with the real path rather than relying on a placeholder.
sed "s|^ExecStart=.*|ExecStart=${BRIDGE}|" pota-bridge.service > "$UNIT"

echo "installed $UNIT"
echo "  ExecStart=${BRIDGE}"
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
