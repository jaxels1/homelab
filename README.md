# Homelab

A calm home screen for a Proxmox VE server. See what's running, install apps in a few clicks, and keep an eye on disks and backups, without learning the Proxmox interface.

It runs on the Proxmox node itself and signs in with your Proxmox login. It's an independent project and isn't affiliated with Proxmox Server Solutions GmbH.

## What it does

- **Home screen** with CPU, memory, storage, network, power and backups, as widgets you can move, resize or remove.
- **App store** with about 30 apps set up for this dashboard (Jellyfin, Immich, Home Assistant, Pi-hole, Nextcloud, Vaultwarden, TrueNAS and more), plus 160+ apps from the [CasaOS app store](https://github.com/IceWhaleTech/CasaOS-AppStore). You pick a name, a size and a password; it builds the container or virtual machine and tells you where to open it.
- **Desktop computers**: Ubuntu Desktop, Windows 11 and Windows 10 as virtual machines, with their screen shown right in the dashboard.
- **Machines**: start, stop, restart, resize, read logs, open the screen or command line, uninstall.
- **Backups**: back a machine up with one button, or switch on a nightly backup that keeps the newest seven. Restore any copy from the same place; the machine stops, goes back, and starts again. An app you removed can be brought back from its backups at the bottom of Machines. Backup jobs you made in Proxmox are shown and left alone.
- **Storage**: how full each pool is, which disks are wearing out, and shared folders that several apps can use. When a disk starts failing, it names the apps and folders on it, and those apps say so too.
- **Quiet and Performance**: one switch for lower power and noise, or full speed.
- **Updates** for the dashboard and its apps, only when you press Update.

## Install

You need Proxmox VE 8 or 9 and its root shell. In the Proxmox web page, open your node, then **Shell**, and paste:

```
bash -c "$(curl -fsSL https://github.com/jaxels1/homelab/releases/latest/download/install.sh)"
```

Then open `https://<your-server>:8443` and sign in with your Proxmox login, such as `root@pam`.

Paste the same line again any time to update, or press **Update** inside the dashboard.

### What the installer changes on your server

- Copies the dashboard to `/opt/pve-dashboard` and runs it as its own unprivileged user, on port 8443 with the node's own certificate.
- Installs Node.js if the node doesn't have version 20 or newer.
- Makes a Proxmox user `dashboard@pve` with a `Dashboard` role and an API token. The role only has the permissions the dashboard uses.
- Adds a small root helper, `pve-dashboard-helper`, for what Proxmox only lets root do: creating app containers with Docker inside and running each app's setup. It only listens on a local socket, only runs setups from its own catalog, and only touches containers it created.
- Adds a node firewall rule that allows port 8443, so the page keeps working if you turn the firewall on.

The download is checked against its published checksum before anything runs.

### Remove it

```
bash /opt/pve-dashboard/uninstall.sh
```

Add `--purge` to also delete its settings and the `dashboard@pve` user. Apps you installed keep running; uninstall them from the dashboard first if you don't want them.

## Try it without a server

```
cd web
npm install
npm run demo
```

Open http://localhost:3100. The demo lab has two simulated nodes, ten machines, a failing disk and a backup history. Nothing real is touched.

## Credits

- Store apps come from the [CasaOS app store](https://github.com/IceWhaleTech/CasaOS-AppStore) (Apache 2.0). This dashboard is independent of CasaOS and IceWhale. Each app downloads from its own publisher when you install it.
- The in-dashboard screen uses [noVNC](https://github.com/novnc/noVNC) (MPL 2.0).
- Proxmox is a registered trademark of Proxmox Server Solutions GmbH.

## Developing

`npm run check` in `web/` runs the type check, lint, tests and a production build.
