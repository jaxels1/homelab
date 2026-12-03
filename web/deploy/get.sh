#!/bin/bash
# One-paste install for the Proxmox shell (node > Shell):
#   bash -c "$(curl -fsSL https://github.com/jaxels1/homelab/releases/latest/download/install.sh)"
# Downloads the latest release, checks it against its published checksum, and runs its installer.
# Running it again updates the dashboard. To remove it: bash /opt/pve-dashboard/uninstall.sh
set -euo pipefail

REPO=jaxels1/homelab
URL="https://github.com/$REPO/releases/latest/download"

[ "$(id -u)" -eq 0 ] || { echo "Run this as root, from the Proxmox shell." >&2; exit 1; }
command -v pveum >/dev/null || { echo "This isn't a Proxmox VE node." >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading the dashboard"
curl -fsSL "$URL/pve-dashboard.tgz" -o "$TMP/pve-dashboard.tgz"
curl -fsSL "$URL/pve-dashboard.tgz.sha256" -o "$TMP/pve-dashboard.tgz.sha256"
(cd "$TMP" && sha256sum -c --quiet pve-dashboard.tgz.sha256) || { echo "The download didn't match its checksum. Try again." >&2; exit 1; }
mkdir "$TMP/bundle"
tar -xzf "$TMP/pve-dashboard.tgz" -C "$TMP/bundle"
bash "$TMP/bundle/install.sh"
