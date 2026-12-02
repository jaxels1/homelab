#!/bin/bash
# Removes the dashboard from this node. Add --purge to also delete its settings and the Proxmox user it used.
set -euo pipefail
NAME=pve-dashboard
[ "$(id -u)" -eq 0 ] || { echo "Run this as root." >&2; exit 1; }

systemctl disable --now "$NAME" 2>/dev/null || true
rm -f /etc/systemd/system/$NAME.service /etc/tmpfiles.d/$NAME.conf
systemctl daemon-reload
pveum user token remove dashboard@pve node >/dev/null 2>&1 || true
rm -rf /opt/$NAME /etc/$NAME

if [ "${1:-}" = "--purge" ]; then
  rm -rf /var/lib/$NAME
  # Only if no other copy of the dashboard still uses the account.
  if ! pveum user token list dashboard@pve --output-format json 2>/dev/null | grep -q tokenid; then
    pveum user delete dashboard@pve 2>/dev/null || true
  fi
  userdel $NAME 2>/dev/null || true
fi
echo "Removed. The CPU keeps its current power mode until the next reboot."
