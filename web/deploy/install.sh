#!/bin/bash
# Installs (or updates) the dashboard on this Proxmox node. Run as root from the unpacked bundle:
#   bash install.sh
# What it does:
#   - installs Node.js from Debian if it isn't there (20 or newer)
#   - copies the app to /opt/pve-dashboard and runs it as the unprivileged user pve-dashboard
#   - makes the Proxmox user dashboard@pve with the Dashboard role and an API token for it
#   - serves https on port 8443 with this node's own certificate, behind a Proxmox sign-in
#   - lets the service switch the CPU between Quiet and Performance
# Running it again updates the app and keeps the token, sign-ins and settings.
set -euo pipefail

SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
NAME=pve-dashboard
APP_DIR=/opt/$NAME
ETC_DIR=/etc/$NAME
ENV_FILE=$ETC_DIR/env
STATE_DIR=/var/lib/$NAME
PORT=${DASHBOARD_PORT:-8443}
PVE_USER=dashboard@pve
PVE_ROLE=Dashboard
TOKEN_NAME=node

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Run this as root."
command -v pveum >/dev/null || fail "This isn't a Proxmox VE node (pveum is missing)."
[ -f "$SRC/app/server.js" ] || fail "The app files are missing. Run this from the unpacked bundle."
[ -f "$SRC/privs.txt" ] || fail "privs.txt is missing from the bundle."
PRIVS=$(tr -d ' \r\n' < "$SRC/privs.txt")

# ---------- Node.js ----------
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ "$(node_major)" -lt 20 ]; then
  say "Installing Node.js from Debian"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs >/dev/null
fi
[ "$(node_major)" -ge 20 ] || fail "Node.js 20 or newer is needed, and Debian's package is older. Install it from nodesource.com, then run this again."
NODE_BIN=$(command -v node)

# ---------- service user and files ----------
id "$NAME" >/dev/null 2>&1 || useradd --system --home-dir "$STATE_DIR" --no-create-home --shell /usr/sbin/nologin "$NAME"

say "Copying the app to $APP_DIR"
systemctl stop "$NAME" 2>/dev/null || true
rm -rf "$APP_DIR.new"
mkdir -p "$APP_DIR.new"
cp -a "$SRC/app" "$SRC/serve.mjs" "$SRC/prestart.sh" "$SRC/uninstall.sh" "$APP_DIR.new/"
chown -R root:root "$APP_DIR.new"
chmod -R u=rwX,go=rX "$APP_DIR.new"
chmod 0755 "$APP_DIR.new/prestart.sh" "$APP_DIR.new/uninstall.sh"
rm -rf "$APP_DIR.old"
[ -d "$APP_DIR" ] && mv "$APP_DIR" "$APP_DIR.old"
mv "$APP_DIR.new" "$APP_DIR"
rm -rf "$APP_DIR.old"
install -d -m 0750 -o "$NAME" -g "$NAME" "$STATE_DIR"

# ---------- Proxmox user, role and token ----------
say "Setting up the Proxmox user $PVE_USER"
if pveum role list --output-format json | grep -q "\"roleid\":\"$PVE_ROLE\""; then
  pveum role modify "$PVE_ROLE" --privs "$PRIVS"
else
  pveum role add "$PVE_ROLE" --privs "$PRIVS"
fi
pveum user list --output-format json | grep -q "\"userid\":\"$PVE_USER\"" || pveum user add "$PVE_USER" --comment "Home dashboard"
pveum acl modify / --users "$PVE_USER" --roles "$PVE_ROLE"

mkdir -p "$ETC_DIR"
chmod 0700 "$ETC_DIR"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
token_ok=0
if [ -n "${PVE_TOKEN_SECRET:-}" ] && pveum user token list "$PVE_USER" --output-format json | grep -q "\"tokenid\":\"$TOKEN_NAME\""; then
  token_ok=1
fi
if [ "$token_ok" -eq 0 ]; then
  pveum user token remove "$PVE_USER" "$TOKEN_NAME" >/dev/null 2>&1 || true
  PVE_TOKEN_SECRET=$(pveum user token add "$PVE_USER" "$TOKEN_NAME" --privsep 0 --comment "Dashboard on this node" --output-format json \
    | "$NODE_BIN" -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>process.stdout.write(JSON.parse(s).value))')
  [ -n "$PVE_TOKEN_SECRET" ] || fail "Proxmox didn't return a token secret."
fi
STEROIDS_AUTH_SECRET=${STEROIDS_AUTH_SECRET:-$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=' | head -c 48)}

umask 077
cat > "$ENV_FILE" <<EOF
# Written by install.sh. Readable by root only; systemd hands it to the service.
PVE_HOST=127.0.0.1:8006
PVE_TOKEN_ID=$PVE_USER!$TOKEN_NAME
PVE_TOKEN_SECRET=$PVE_TOKEN_SECRET
PVE_INSECURE_TLS=true
STEROIDS_AUTH_SECRET=$STEROIDS_AUTH_SECRET
STEROIDS_DATA_DIR=$STATE_DIR
STEROIDS_NODE_NAME=$(hostname)
DASHBOARD_PORT=$PORT
EOF
umask 022

# ---------- CPU power modes ----------
cat > /etc/tmpfiles.d/$NAME.conf <<EOF
# Lets the dashboard switch the CPU between Quiet and Performance.
z /sys/devices/system/cpu/cpufreq/policy*/scaling_governor 0664 root $NAME -
z /sys/devices/system/cpu/cpufreq/policy*/energy_performance_preference 0664 root $NAME -
EOF

# ---------- service ----------
cat > /etc/systemd/system/$NAME.service <<EOF
[Unit]
Description=Home dashboard for Proxmox
After=network-online.target pveproxy.service
Wants=network-online.target

[Service]
User=$NAME
Group=$NAME
EnvironmentFile=$ENV_FILE
ExecStartPre=+$APP_DIR/prestart.sh
ExecStart=$NODE_BIN $APP_DIR/serve.mjs
WorkingDirectory=$APP_DIR
RuntimeDirectory=$NAME
StateDirectory=$NAME
Restart=always
RestartSec=3
# Restart weekly so a renewed certificate is picked up.
RuntimeMaxSec=7d
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now "$NAME" >/dev/null
say "Starting"
up=0
for _ in $(seq 1 30); do
  if curl -sk -o /dev/null --max-time 2 "https://127.0.0.1:$PORT/login"; then up=1; break; fi
  sleep 1
done
[ "$up" -eq 1 ] || { journalctl -u "$NAME" -n 40 --no-pager; fail "The dashboard didn't answer on port $PORT. The log is above."; }

ADDR=$(hostname -I 2>/dev/null | awk '{print $1}')
echo
say "Done. Open https://${ADDR:-this-node}:$PORT"
echo "Sign in with your Proxmox login (root@pam or any account with VM.PowerMgmt on /)."
echo "The certificate is the same one the Proxmox web interface uses, so your browser asks once."
if pve-firewall status 2>/dev/null | grep -q "enabled/running"; then
  echo "The Proxmox firewall is on. If the page doesn't load, allow TCP $PORT on this node (Datacenter > Firewall, or node > Firewall)."
fi
echo "To remove it: bash $APP_DIR/uninstall.sh"
