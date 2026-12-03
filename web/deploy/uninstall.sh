#!/bin/bash
# Removes the dashboard from this node. Add --purge to also delete its settings and the Proxmox user it used.
# Apps it installed keep running; remove those from the dashboard first if you don't want them.
set -euo pipefail
NAME=pve-dashboard
[ "$(id -u)" -eq 0 ] || { echo "Run this as root." >&2; exit 1; }

systemctl disable --now "$NAME" "$NAME-helper" 2>/dev/null || true
rm -f /etc/systemd/system/$NAME.service /etc/systemd/system/$NAME-helper.service /etc/tmpfiles.d/$NAME.conf
systemctl daemon-reload
pveum user token remove dashboard@pve node >/dev/null 2>&1 || true
rm -rf /opt/$NAME /opt/$NAME-node /etc/$NAME

# The firewall rule the installer added, found by its comment.
NODE_NAME=$(hostname)
POS=$(pvesh get "/nodes/$NODE_NAME/firewall/rules" --output-format json 2>/dev/null \
  | grep -oE '\{[^}]*"comment":"pve-dashboard"[^}]*\}' | grep -oE '"pos":[0-9]+' | head -1 | cut -d: -f2 || true)
[ -n "$POS" ] && pvesh delete "/nodes/$NODE_NAME/firewall/rules/$POS" >/dev/null 2>&1 || true

# The Docker-ready base the helper copied apps from. Apps are full copies, so they don't need it.
for ID in $(pvesh get /cluster/resources --type vm --output-format json 2>/dev/null \
  | grep -oE '\{[^}]*"tags":"steroids-base"[^}]*\}' | grep '"template":1' | grep -oE '"vmid":[0-9]+' | cut -d: -f2); do
  pct destroy "$ID" >/dev/null 2>&1 && echo "Removed the app base template $ID." || true
done

if [ "${1:-}" = "--purge" ]; then
  rm -rf /var/lib/$NAME /var/lib/$NAME-helper
  # Only if no other copy of the dashboard still uses the account.
  if ! pveum user token list dashboard@pve --output-format json 2>/dev/null | grep -q tokenid; then
    pveum user delete dashboard@pve 2>/dev/null || true
  fi
  userdel $NAME 2>/dev/null || true
fi
echo "Removed. The CPU keeps its current power mode until the next reboot."
