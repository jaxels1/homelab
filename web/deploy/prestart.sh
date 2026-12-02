#!/bin/bash
# Runs as root each time the dashboard service starts (ExecStartPre=+).
# 1. Copies the node's web certificate where the service user can read it.
# 2. Lets the service user change the CPU governor (Quiet / Performance).
# 3. Puts back the power mode chosen before the last reboot.
set -euo pipefail

SVC_USER=pve-dashboard
RUN_DIR=/run/pve-dashboard
STATE_DIR=/var/lib/pve-dashboard

# The custom or ACME certificate when there is one, otherwise the one Proxmox made on install.
if [ -s /etc/pve/local/pveproxy-ssl.pem ] && [ -s /etc/pve/local/pveproxy-ssl.key ]; then
  CERT=/etc/pve/local/pveproxy-ssl.pem KEY=/etc/pve/local/pveproxy-ssl.key
else
  CERT=/etc/pve/local/pve-ssl.pem KEY=/etc/pve/local/pve-ssl.key
fi
install -d -m 0750 -o "$SVC_USER" -g "$SVC_USER" "$RUN_DIR"
install -m 0600 -o "$SVC_USER" -g "$SVC_USER" "$CERT" "$RUN_DIR/cert.pem"
install -m 0600 -o "$SVC_USER" -g "$SVC_USER" "$KEY" "$RUN_DIR/key.pem"

# cpufreq drivers can load after boot-time tmpfiles ran, so apply the rule again here.
systemd-tmpfiles --create /etc/tmpfiles.d/pve-dashboard.conf 2>/dev/null || true

mode=$(cat "$STATE_DIR/power-mode" 2>/dev/null || true)
if [ "$mode" = performance ] || [ "$mode" = quiet ]; then
  for p in /sys/devices/system/cpu/cpufreq/policy*; do
    [ -w "$p/scaling_governor" ] || continue
    avail=$(cat "$p/scaling_available_governors")
    if [ "$mode" = performance ]; then gov=performance; epp=performance
    else
      gov=""; epp=balance_power
      for g in powersave schedutil conservative ondemand; do
        case " $avail " in *" $g "*) gov=$g; break ;; esac
      done
    fi
    [ -n "$gov" ] && echo "$gov" > "$p/scaling_governor" || true
    [ -w "$p/energy_performance_preference" ] && echo "$epp" > "$p/energy_performance_preference" 2>/dev/null || true
  done
fi
exit 0
