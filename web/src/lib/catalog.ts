/**
 * The app store catalog. Each entry says how Steroids installs the app on a real host:
 * - `oci`: Proxmox VE 9.1+ application container from an OCI image.
 * - `compose`: Debian container with nesting, finished by one `pct exec` command (multi-container apps).
 * - `vm-iso`: a virtual machine booted from the vendor's installer ISO.
 */

export type Category = "gaming" | "nas" | "media" | "network" | "home" | "desktop" | "ai" | "developer";
export type InstallKind = "oci" | "compose" | "vm-iso";
export type Tier = "light" | "standard" | "heavy";

export interface Resources {
  cores: number;
  memoryMB: number;
  diskGB: number;
}

export interface AppPort {
  port: number;
  protocol: "tcp" | "udp";
  label: string;
}

export interface CatalogApp {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: Category;
  icon: string;
  kind: InstallKind;
  /** OCI image reference for `oci` apps. */
  image?: string;
  /** Shell run inside the container for `compose` apps. */
  setup?: string;
  /** Where to get the installer for `vm-iso` apps. */
  isoPage?: string;
  isoFile?: string;
  /** The dashboard can find and download the newest installer itself. */
  isoLatest?: "truenas" | "omv" | "ubuntu";
  /** Step-by-step help for getting the installer link, when the dashboard can't fetch it itself. */
  isoHelp?: string;
  /** Windows needs different virtual hardware: UEFI, a TPM for 11, and a disk and network card it has drivers for. */
  vm?: { os: "win10" | "win11" };
  /** NAS apps keep files on a second disk; this is its starting size in GB. */
  dataDiskGB?: number;
  ports: AppPort[];
  /** Port the launcher opens, or none for headless servers. */
  web?: { port: number; scheme: "http" | "https"; path?: string };
  resources: Record<Tier, Resources>;
  /** Folder inside the app that makes sense to back with a shared folder. */
  dataPath?: string;
  env?: Record<string, string>;
  /** Extra `docker run` flags an `oci` app needs, such as capabilities. */
  dockerArgs?: string;
  /**
   * Apps whose first password can be chosen in the install form. `env` lists the variables that receive it;
   * `filebrowser` hands File Browser a bcrypt hash for its first user.
   */
  password?: { label: string; user?: string; min: number; env?: string[]; filebrowser?: boolean };
  /** One plain sentence shown before install when something needs attention. */
  note?: string;
  website: string;
  featured?: boolean;
  /** Apps listed from the CasaOS app store rather than built in. */
  source?: "casaos";
  /** The app's folder name in the CasaOS store. */
  storeKey?: string;
  /** A picture for store apps, which don't use the built-in icons. */
  iconUrl?: string;
}

export const CATEGORIES: { id: Category; name: string }[] = [
  { id: "media", name: "Media" },
  { id: "nas", name: "NAS & Storage" },
  { id: "network", name: "Networking" },
  { id: "home", name: "Productivity & Smart Home" },
  { id: "gaming", name: "Gaming" },
  { id: "desktop", name: "Desktop computers" },
  { id: "ai", name: "AI" },
  { id: "developer", name: "Developer tools" },
];

const r = (cores: number, memoryMB: number, diskGB: number): Resources => ({ cores, memoryMB, diskGB });

export const CATALOG: CatalogApp[] = [
  {
    id: "jellyfin",
    name: "Jellyfin",
    tagline: "Stream your movies and shows to every screen",
    description:
      "A free media server. Point it at a folder of films, series or music and it fetches artwork, keeps track of what you've watched and streams to phones, TVs and browsers.",
    category: "media",
    icon: "film",
    kind: "oci",
    image: "docker.io/jellyfin/jellyfin:latest",
    ports: [
      { port: 8096, protocol: "tcp", label: "Web and apps" },
      { port: 7359, protocol: "udp", label: "Discovery on your network" },
    ],
    web: { port: 8096, scheme: "http" },
    resources: { light: r(2, 2048, 8), standard: r(4, 4096, 16), heavy: r(6, 8192, 32) },
    dataPath: "/media",
    website: "https://jellyfin.org",
    featured: true,
  },
  {
    id: "immich",
    name: "Immich",
    tagline: "Back up the photos on your phones",
    description:
      "A self-hosted photo library with automatic phone backup, face grouping and search. It runs as a small stack of containers, so Steroids sets up Docker inside one container.",
    category: "media",
    icon: "images",
    kind: "compose",
    setup:
      "(command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh) && mkdir -p /opt/immich && cd /opt/immich && curl -fsSLO https://github.com/immich-app/immich/releases/latest/download/docker-compose.yml && curl -fsSL -o .env https://github.com/immich-app/immich/releases/latest/download/example.env && docker compose up -d",
    ports: [{ port: 2283, protocol: "tcp", label: "Web and apps" }],
    web: { port: 2283, scheme: "http" },
    resources: { light: r(2, 4096, 16), standard: r(4, 6144, 32), heavy: r(6, 8192, 64) },
    dataPath: "/opt/immich/library",
    note: "Machine learning uses most of the memory. Standard is the smallest size that runs face search well.",
    website: "https://immich.app",
    featured: true,
  },
  {
    id: "plex",
    name: "Plex",
    tagline: "The media server most TVs already have an app for",
    description:
      "Organises your media and streams it to Plex apps. Some features, such as hardware transcoding and downloads, need a Plex Pass.",
    category: "media",
    icon: "clapperboard",
    kind: "oci",
    image: "docker.io/plexinc/pms-docker:latest",
    ports: [{ port: 32400, protocol: "tcp", label: "Web and apps" }],
    web: { port: 32400, scheme: "http", path: "/web" },
    resources: { light: r(2, 2048, 8), standard: r(4, 4096, 16), heavy: r(6, 8192, 32) },
    dataPath: "/data",
    website: "https://www.plex.tv",
  },
  {
    id: "audiobookshelf",
    name: "Audiobookshelf",
    tagline: "Audiobooks and podcasts that remember your place",
    description: "Serves your audiobooks and podcasts with progress sync across the phone apps.",
    category: "media",
    icon: "headphones",
    kind: "oci",
    image: "ghcr.io/advplyr/audiobookshelf:latest",
    ports: [{ port: 80, protocol: "tcp", label: "Web and apps" }],
    web: { port: 80, scheme: "http" },
    resources: { light: r(1, 512, 4), standard: r(2, 1024, 8), heavy: r(2, 2048, 16) },
    dataPath: "/audiobooks",
    website: "https://www.audiobookshelf.org",
  },
  {
    id: "filebrowser",
    name: "File Browser",
    tagline: "Your shared folders in a browser tab",
    description:
      "Upload, download, rename and share files in your shared folders from any browser. A friendly front door for the NAS.",
    category: "nas",
    icon: "folder-open",
    kind: "oci",
    image: "docker.io/filebrowser/filebrowser:latest",
    ports: [{ port: 80, protocol: "tcp", label: "Web" }],
    web: { port: 80, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 8) },
    dataPath: "/srv",
    note: "Sign in as admin with the password you pick below. If you skip it, File Browser makes a random one, shown in its Logs after install.",
    password: { label: "Password for admin", user: "admin", min: 12, filebrowser: true },
    website: "https://filebrowser.org",
    featured: true,
  },
  {
    id: "samba",
    name: "Samba file sharing",
    tagline: "Shared folders that show up in Finder and Explorer",
    description:
      "Turns a shared folder into a network drive for Windows, macOS and Linux. Pick a shared folder during install and it's shared under the same name.",
    category: "nas",
    icon: "share",
    kind: "oci",
    image: "ghcr.io/servercontainers/samba:latest",
    ports: [{ port: 445, protocol: "tcp", label: "Windows file sharing (SMB)" }],
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    dataPath: "/shares/data",
    website: "https://www.samba.org",
  },
  {
    id: "truenas",
    name: "TrueNAS SCALE",
    tagline: "A full NAS operating system with ZFS",
    description:
      "Runs as its own virtual machine. The dashboard downloads the installer, makes the machine with a second disk for your files and starts it. You finish setup on its screen, right here in the dashboard.",
    category: "nas",
    icon: "database",
    kind: "vm-iso",
    isoPage: "https://www.truenas.com/download-truenas-scale/",
    isoFile: "TrueNAS-SCALE.iso",
    isoLatest: "truenas",
    dataDiskGB: 32,
    ports: [{ port: 443, protocol: "tcp", label: "Web interface" }],
    web: { port: 443, scheme: "https" },
    resources: { light: r(2, 8192, 32), standard: r(4, 16384, 32), heavy: r(6, 32768, 64) },
    note: "TrueNAS wants 8 GB of memory. Just trying it out? 4 GB works if you set Memory under Advanced options. On a small machine, File Browser plus Samba is lighter.",
    website: "https://www.truenas.com",
  },
  {
    id: "openmediavault",
    name: "OpenMediaVault",
    tagline: "A light NAS for small machines",
    description:
      "A Debian-based NAS with a web interface for shares, users and plugins. Runs as its own virtual machine with a second disk for your files; you finish the installer on its screen, right here in the dashboard.",
    category: "nas",
    icon: "server",
    kind: "vm-iso",
    isoPage: "https://www.openmediavault.org/download.html",
    isoFile: "openmediavault_amd64.iso",
    isoLatest: "omv",
    dataDiskGB: 32,
    ports: [{ port: 80, protocol: "tcp", label: "Web interface" }],
    web: { port: 80, scheme: "http" },
    resources: { light: r(1, 2048, 16), standard: r(2, 4096, 16), heavy: r(4, 8192, 32) },
    website: "https://www.openmediavault.org",
  },
  {
    id: "ubuntu-desktop",
    name: "Ubuntu Desktop",
    tagline: "A full Linux desktop you use in the browser",
    description:
      "A complete computer with a desktop, web browser and apps, running as a virtual machine. The dashboard downloads the newest long-term release, makes the machine and starts the installer. You click through the installer on its screen, right here in the dashboard.",
    category: "desktop",
    icon: "laptop",
    kind: "vm-iso",
    isoPage: "https://ubuntu.com/download/desktop",
    isoFile: "ubuntu-desktop.iso",
    isoLatest: "ubuntu",
    ports: [],
    resources: { light: r(2, 4096, 32), standard: r(4, 8192, 64), heavy: r(6, 16384, 128) },
    note: "Ubuntu Desktop wants 4 GB of memory and runs best with 8. The installer is about 6 GB, so the first download takes a while.",
    website: "https://ubuntu.com/desktop",
  },
  {
    id: "windows-11",
    name: "Windows 11",
    tagline: "A Windows PC on your server",
    description:
      "Windows 11 as a virtual machine, with the secure boot and TPM chip it requires already set up. You get the installer link from Microsoft's site, then click through Windows setup on its screen, right here in the dashboard.",
    category: "desktop",
    icon: "app-window",
    kind: "vm-iso",
    vm: { os: "win11" },
    isoPage: "https://www.microsoft.com/software-download/windows11",
    isoFile: "Win11",
    isoHelp:
      "On Microsoft's page, find \"Download Windows 11 Disk Image (ISO) for x64 devices\", pick Windows 11 and click Download. Pick your language and click Confirm. Then right-click \"64-bit Download\", choose Copy link, and paste it here. The link works for 24 hours.",
    ports: [],
    resources: { light: r(2, 4096, 64), standard: r(4, 8192, 80), heavy: r(8, 16384, 128) },
    note: "Windows 11 needs at least 4 GB of memory and 64 GB of disk, and runs much better with 8 GB. To activate it you need your own Windows license key.",
    website: "https://www.microsoft.com/windows",
  },
  {
    id: "windows-10",
    name: "Windows 10",
    tagline: "The previous Windows, for older programs",
    description:
      "Windows 10 as a virtual machine. You get the installer link from Microsoft's site, then click through Windows setup on its screen, right here in the dashboard.",
    category: "desktop",
    icon: "app-window",
    kind: "vm-iso",
    vm: { os: "win10" },
    isoPage: "https://www.microsoft.com/software-download/windows10ISO",
    isoFile: "Win10",
    isoHelp:
      "Microsoft's page only offers the file when it thinks you're not on Windows. Open it on a phone or Mac, or in Edge press F12, then Ctrl+Shift+M, and reload. Pick Windows 10, your language and \"64-bit Download\", copy that link and paste it here. The link works for 24 hours.",
    ports: [],
    resources: { light: r(2, 4096, 48), standard: r(4, 8192, 64), heavy: r(8, 16384, 128) },
    note: "Microsoft stopped security updates for Windows 10 in October 2025 unless you pay for extended updates. Pick Windows 11 unless a program needs 10. You need your own license key to activate it.",
    website: "https://www.microsoft.com/windows",
  },
  {
    id: "syncthing",
    name: "Syncthing",
    tagline: "Keep folders in sync between your devices",
    description: "Peer-to-peer folder sync. No cloud account, and files never leave your devices.",
    category: "nas",
    icon: "folder-sync",
    kind: "oci",
    image: "docker.io/syncthing/syncthing:latest",
    ports: [
      { port: 8384, protocol: "tcp", label: "Web" },
      { port: 22000, protocol: "tcp", label: "Sync" },
      { port: 21027, protocol: "udp", label: "Discovery" },
    ],
    web: { port: 8384, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 8) },
    dataPath: "/var/syncthing",
    website: "https://syncthing.net",
  },
  {
    id: "pihole",
    name: "Pi-hole",
    tagline: "Block ads for every device at home",
    description:
      "A DNS server that drops requests to ad and tracker domains. Point your router's DNS at it and every phone, TV and laptop is covered.",
    category: "network",
    icon: "shield-check",
    kind: "oci",
    image: "docker.io/pihole/pihole:latest",
    ports: [
      { port: 80, protocol: "tcp", label: "Admin page" },
      { port: 53, protocol: "udp", label: "DNS" },
      { port: 53, protocol: "tcp", label: "DNS" },
    ],
    web: { port: 80, scheme: "http", path: "/admin" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    note: "Give it a fixed address under Advanced, so your router can point at it.",
    password: { label: "Password for the admin page", min: 8, env: ["FTLCONF_webserver_api_password"] },
    website: "https://pi-hole.net",
    featured: true,
  },
  {
    id: "adguard",
    name: "AdGuard Home",
    tagline: "Network-wide ad blocking with encrypted DNS",
    description: "Blocks ads and trackers for your whole network and can forward DNS over HTTPS.",
    category: "network",
    icon: "shield-half",
    kind: "oci",
    image: "docker.io/adguard/adguardhome:latest",
    ports: [
      { port: 3000, protocol: "tcp", label: "First-time setup" },
      { port: 53, protocol: "udp", label: "DNS" },
    ],
    web: { port: 3000, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    website: "https://adguard.com/adguard-home/overview.html",
  },
  {
    id: "npm",
    name: "Nginx Proxy Manager",
    tagline: "Nice addresses and HTTPS for your apps",
    description:
      "Gives apps names like photos.home.example with free Let's Encrypt certificates, all from a web page instead of config files.",
    category: "network",
    icon: "waypoints",
    kind: "oci",
    image: "docker.io/jc21/nginx-proxy-manager:latest",
    ports: [
      { port: 81, protocol: "tcp", label: "Admin page" },
      { port: 80, protocol: "tcp", label: "HTTP" },
      { port: 443, protocol: "tcp", label: "HTTPS" },
    ],
    web: { port: 81, scheme: "http" },
    resources: { light: r(1, 512, 4), standard: r(1, 1024, 4), heavy: r(2, 1024, 8) },
    password: { label: "Password for admin@example.com", user: "admin@example.com", min: 8, env: ["INITIAL_ADMIN_PASSWORD"] },
    env: { INITIAL_ADMIN_EMAIL: "admin@example.com" },
    website: "https://nginxproxymanager.com",
  },
  {
    id: "wg-easy",
    name: "WireGuard Easy",
    tagline: "Reach your lab from anywhere",
    description: "A WireGuard VPN with a web page for adding phones and laptops by QR code.",
    category: "network",
    icon: "lock-keyhole",
    kind: "oci",
    image: "ghcr.io/wg-easy/wg-easy:latest",
    ports: [
      { port: 51821, protocol: "tcp", label: "Web" },
      { port: 51820, protocol: "udp", label: "VPN" },
    ],
    web: { port: 51821, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 2), heavy: r(2, 512, 4) },
    dockerArgs: "--cap-add NET_ADMIN --cap-add SYS_MODULE --sysctl net.ipv4.ip_forward=1 --sysctl net.ipv4.conf.all.src_valid_mark=1",
    note: "Forward UDP port 51820 on your router to this app's address so devices can connect from outside.",
    website: "https://github.com/wg-easy/wg-easy",
  },
  {
    id: "uptime-kuma",
    name: "Uptime Kuma",
    tagline: "Know when something goes down",
    description: "Checks your sites and apps every minute and tells you on your phone when one stops answering.",
    category: "network",
    icon: "heart-pulse",
    kind: "oci",
    image: "docker.io/louislam/uptime-kuma:1",
    ports: [{ port: 3001, protocol: "tcp", label: "Web" }],
    web: { port: 3001, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    website: "https://uptime.kuma.pet",
  },
  {
    id: "home-assistant",
    name: "Home Assistant",
    tagline: "Run your smart home locally",
    description:
      "Connects lights, sensors, thermostats and thousands of other devices, with automations that keep working when the internet doesn't.",
    category: "home",
    icon: "house",
    kind: "oci",
    image: "ghcr.io/home-assistant/home-assistant:stable",
    ports: [{ port: 8123, protocol: "tcp", label: "Web and apps" }],
    web: { port: 8123, scheme: "http" },
    resources: { light: r(2, 2048, 8), standard: r(2, 4096, 16), heavy: r(4, 4096, 32) },
    note: "This is Home Assistant Container. Add-ons need Home Assistant OS, which runs as a full virtual machine.",
    website: "https://www.home-assistant.io",
    featured: true,
  },
  {
    id: "vaultwarden",
    name: "Vaultwarden",
    tagline: "A password manager for the whole family",
    description: "A lightweight server for the Bitwarden apps and browser extensions.",
    category: "home",
    icon: "key-round",
    kind: "oci",
    image: "docker.io/vaultwarden/server:latest",
    ports: [{ port: 80, protocol: "tcp", label: "Web vault and apps" }],
    web: { port: 80, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    note: "Browsers only open the web vault over HTTPS. Put it behind Nginx Proxy Manager before you sign in.",
    website: "https://github.com/dani-garcia/vaultwarden",
  },
  {
    id: "nextcloud",
    name: "Nextcloud",
    tagline: "Files, calendars and contacts you own",
    description: "Your own cloud drive with calendar and contact sync for phones and desktops.",
    category: "home",
    icon: "cloud",
    kind: "oci",
    image: "docker.io/library/nextcloud:latest",
    ports: [{ port: 80, protocol: "tcp", label: "Web and apps" }],
    web: { port: 80, scheme: "http" },
    resources: { light: r(2, 1024, 16), standard: r(2, 2048, 32), heavy: r(4, 4096, 64) },
    dataPath: "/var/www/html/data",
    website: "https://nextcloud.com",
  },
  {
    id: "paperless",
    name: "Paperless-ngx",
    tagline: "Scan it, search it, shred the paper",
    description: "Reads your scanned letters and receipts, tags them and makes every word searchable.",
    category: "home",
    icon: "file-text",
    kind: "compose",
    setup:
      "(command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh) && mkdir -p /opt/paperless && cd /opt/paperless && curl -fsSLO https://raw.githubusercontent.com/paperless-ngx/paperless-ngx/main/docker/compose/docker-compose.sqlite.yml && mv docker-compose.sqlite.yml docker-compose.yml && curl -fsSL -o docker-compose.env https://raw.githubusercontent.com/paperless-ngx/paperless-ngx/main/docker/compose/docker-compose.env && docker compose up -d",
    ports: [{ port: 8000, protocol: "tcp", label: "Web" }],
    web: { port: 8000, scheme: "http" },
    resources: { light: r(2, 2048, 8), standard: r(2, 4096, 16), heavy: r(4, 4096, 32) },
    dataPath: "/opt/paperless/consume",
    website: "https://docs.paperless-ngx.com",
  },
  {
    id: "node-red",
    name: "Node-RED",
    tagline: "Wire up automations by dragging boxes",
    description: "A visual tool for connecting devices, APIs and services. Popular next to Home Assistant.",
    category: "home",
    icon: "workflow",
    kind: "oci",
    image: "docker.io/nodered/node-red:latest",
    ports: [{ port: 1880, protocol: "tcp", label: "Editor" }],
    web: { port: 1880, scheme: "http" },
    resources: { light: r(1, 256, 2), standard: r(1, 512, 4), heavy: r(2, 1024, 4) },
    website: "https://nodered.org",
  },
  {
    id: "gitea",
    name: "Gitea",
    tagline: "Your own place for code",
    description: "Git hosting with pull requests, issues and a package registry, light enough for a mini PC.",
    category: "home",
    icon: "git-branch",
    kind: "oci",
    image: "docker.io/gitea/gitea:latest",
    ports: [
      { port: 3000, protocol: "tcp", label: "Web" },
      { port: 22, protocol: "tcp", label: "Git over SSH" },
    ],
    web: { port: 3000, scheme: "http" },
    resources: { light: r(1, 512, 8), standard: r(2, 1024, 16), heavy: r(2, 2048, 32) },
    website: "https://about.gitea.com",
  },
  {
    id: "crafty",
    name: "Crafty Controller",
    tagline: "Run Minecraft servers from a web page",
    description:
      "Creates, starts, backs up and updates Minecraft Java and Bedrock servers. Friends join with the app's address.",
    category: "gaming",
    icon: "pickaxe",
    kind: "oci",
    image: "registry.gitlab.com/crafty-controller/crafty-4:latest",
    ports: [
      { port: 8443, protocol: "tcp", label: "Web" },
      { port: 25565, protocol: "tcp", label: "Minecraft Java" },
      { port: 19132, protocol: "udp", label: "Minecraft Bedrock" },
    ],
    web: { port: 8443, scheme: "https" },
    resources: { light: r(2, 4096, 16), standard: r(4, 6144, 24), heavy: r(4, 8192, 40) },
    note: "The first sign-in password is written to the app's logs. Open Logs after install to copy it.",
    website: "https://craftycontrol.com",
    featured: true,
  },
  {
    id: "valheim",
    name: "Valheim server",
    tagline: "A dedicated world for your Viking crew",
    description: "Keeps your Valheim world online when the host player logs off, with automatic backups.",
    category: "gaming",
    icon: "swords",
    kind: "oci",
    image: "docker.io/lloesche/valheim-server:latest",
    ports: [
      { port: 2456, protocol: "udp", label: "Game" },
      { port: 2457, protocol: "udp", label: "Game" },
    ],
    resources: { light: r(2, 4096, 16), standard: r(2, 6144, 16), heavy: r(4, 8192, 24) },
    env: { SERVER_NAME: "Homelab", WORLD_NAME: "Dedicated", SERVER_PASS: "change-me" },
    password: { label: "Server password (friends type it to join)", min: 5, env: ["SERVER_PASS"] },
    note: "Change the server password in the app's settings before friends join.",
    website: "https://github.com/lloesche/valheim-server-docker",
  },
  {
    id: "minecraft-bedrock",
    name: "Minecraft Bedrock",
    tagline: "A world for phones, consoles and Windows",
    description: "A plain Bedrock Dedicated Server. Players on Switch, Xbox, phones and Windows can join.",
    category: "gaming",
    icon: "box",
    kind: "oci",
    image: "docker.io/itzg/minecraft-bedrock-server:latest",
    ports: [{ port: 19132, protocol: "udp", label: "Game" }],
    resources: { light: r(1, 1024, 4), standard: r(2, 2048, 8), heavy: r(4, 4096, 16) },
    env: { EULA: "TRUE" },
    note: "Installing accepts the Minecraft End User License Agreement.",
    website: "https://www.minecraft.net/en-us/download/server/bedrock",
  },
];

export const CATALOG_BY_ID: Record<string, CatalogApp> = Object.fromEntries(CATALOG.map((a) => [a.id, a]));

/**
 * How to get into each app the first time. `user` is the name to type; `how` explains the rest; `skipped` replaces
 * `how` for apps that take a password during install when the person chose not to set one.
 */
const LOGIN: Record<string, { user?: string; how: string; skipped?: string }> = {
  jellyfin: { how: "There's no account yet. The first time you open it, a setup screen asks you to make one; that becomes the admin." },
  immich: { how: "There's no account yet. Click Getting started and make the admin account with your email and a password." },
  plex: { how: "Sign in with your Plex account from plex.tv. The first person to sign in on your home network claims the server." },
  audiobookshelf: { user: "root", how: "The first time you open it, it asks you to pick a password for the root user." },
  filebrowser: { user: "admin", how: "Use the password you chose.", skipped: "File Browser made a random password. Open Logs on the app's page and copy it from there." },
  syncthing: { how: "There's no sign-in at first. Set a user name and password under Actions, then Settings, then GUI." },
  pihole: { how: "There's no user name, only the password you chose.", skipped: "Pi-hole made a random password. Open Logs on the app's page and copy it from there." },
  adguard: { how: "The first time you open it, a setup screen asks you to choose a user name and password." },
  npm: { user: "admin@example.com", how: "Use the password you chose. You can change the email under your profile after you sign in.", skipped: "Try the default password, changeme, and change it right away. Newer versions ask you to make an account instead." },
  "wg-easy": { how: "The first time you open it, a setup screen asks you to make the admin account." },
  "uptime-kuma": { how: "The first time you open it, it asks you to make the admin account." },
  "home-assistant": { how: "The first time you open it, it asks you to make your account. Setup can take a few minutes on the first start." },
  vaultwarden: { how: "Make an account in the web vault. Browsers only allow that over HTTPS, so put it behind Nginx Proxy Manager first." },
  nextcloud: { how: "The first time you open it, it asks you to make the admin account." },
  "node-red": { how: "There's no sign-in. Anyone on your network can open it, so don't forward its port to the internet." },
  gitea: { how: "The first time you open it, an install page asks for settings. Make the admin account at the bottom of that page." },
  crafty: { user: "admin", how: "The password is written to the app's logs. Open Logs on the app's page and copy it." },
  valheim: { how: "There's no web page. Friends join from Valheim with this app's address and the server password you chose.", skipped: "There's no web page, and no server password. Anyone who finds the address can join." },
  "minecraft-bedrock": { how: "There's no sign-in. Join from Minecraft with this app's address, port 19132." },
  openmediavault: { user: "admin", how: "The password is openmediavault. Change it right after you sign in." },
  truenas: { user: "truenas_admin", how: "Use the password you set in the TrueNAS installer." },
  "ubuntu-desktop": { how: "Use the user name and password you make in the Ubuntu installer. Open it any time with Show screen on its page." },
  "windows-11": { how: "Use the account you make during Windows setup. Open it any time with Show screen on its page." },
  "windows-10": { how: "Use the account you make during Windows setup. Open it any time with Show screen on its page." },
};

/** How to sign in to an app after installing it, or a plain fallback. */
export function signInFor(app: CatalogApp, choseNoPassword = false): { user?: string; how: string } {
  const l = LOGIN[app.id];
  if (!l) return { how: "Open it and follow its first-run steps to make your account." };
  return { user: l.user, how: choseNoPassword && l.skipped ? l.skipped : l.how };
}

/**
 * The shell that sets up an app inside a fresh Debian container: wait for the network, then install Docker and run the
 * app's image with its ports published. Used for `oci` apps, because Proxmox's own app containers are still a preview
 * and many images stop right after starting there. No $, quotes or backticks, since it is pasted into a root shell
 * inside double quotes.
 */
export function dockerSetup(app: CatalogApp, webPort?: number | string, opts: { password?: boolean } = {}): string {
  if (!app.image) return "";
  // With a chosen password: the helper drops it in /root/.app-password (never in this text), the script reads it
  // into PW, hands it to the app, then deletes the file. Only used by the helper, which runs no host shell.
  const pw = opts.password && app.password ? app.password : undefined;
  const pwEnv = pw?.env?.map((k) => `-e ${k}="$PW"`) ?? [];
  const pwArgs = pw?.filebrowser ? [`--password "$(docker run --rm --entrypoint filebrowser ${app.image} hash "$PW")"`] : [];
  const ports = app.ports.map((p) => {
    const outside = app.web && p.port === app.web.port && webPort ? webPort : p.port;
    return `-p ${outside}:${p.port}${p.protocol === "udp" ? "/udp" : ""}`;
  });
  const parts = [
    "docker run -d",
    `--name ${app.id}`,
    "--restart unless-stopped",
    ...ports,
    ...Object.entries(app.env ?? {}).map(([k, v]) => `-e ${k}=${v}`),
    ...pwEnv,
    ...(app.dataPath ? [`-v ${app.dataPath}:${app.dataPath}`] : []),
    ...(app.dockerArgs ? [app.dockerArgs] : []),
    app.image,
    ...pwArgs,
  ];
  if (!pw) return `${INSTALL_DOCKER} && ${parts.join(" ")}`;
  return `${INSTALL_DOCKER} && PW=$(cat /root/.app-password) && rm -f /root/.app-password && ${parts.join(" ")}`;
}

/** Installs Docker unless it is already there, as it is in containers copied from the helper's Docker-ready base. */
export const INSTALL_DOCKER = "(command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh)";

/** Prints UPDATE when a newer app image is out (and already downloaded, so the update itself is quick), else CURRENT. */
export function checkCommand(app: CatalogApp): string | undefined {
  if (app.kind === "oci" && app.image) {
    return `docker pull -q ${app.image} >/dev/null 2>&1; if [ "$(docker inspect -f '{{.Image}}' ${app.id})" = "$(docker image inspect -f '{{.Id}}' ${app.image})" ]; then echo CURRENT; else echo UPDATE; fi`;
  }
  const dir = composeDir(app);
  if (!dir) return undefined;
  return `cd ${dir} && docker compose pull -q >/dev/null 2>&1; for c in $(docker compose ps -q); do i=$(docker inspect -f '{{.Config.Image}}' $c); if [ "$(docker inspect -f '{{.Image}}' $c)" != "$(docker image inspect -f '{{.Id}}' $i)" ]; then echo UPDATE; exit 0; fi; done; echo CURRENT`;
}

/**
 * Replaces the app with the newer image and keeps its data: the old container's volumes and its own settings
 * (the catalog's variables, including a chosen password) carry over. If the new one won't start, the old one comes back.
 */
export function updateCommand(app: CatalogApp): string | undefined {
  if (app.kind === "oci" && app.image) {
    const n = app.id;
    const keys = [...Object.keys(app.env ?? {}), ...(app.password?.env ?? [])];
    const keepEnv = keys.length
      ? `docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' ${n} | grep -E '^(${keys.join("|")})=' > /root/.app-env || true`
      : ": > /root/.app-env";
    const ports = app.ports.map((p) => {
      const outside = app.web && p.port === app.web.port ? "{{WEB_PORT}}" : p.port;
      return `-p ${outside}:${p.port}${p.protocol === "udp" ? "/udp" : ""}`;
    });
    const run = ["docker run -d", `--name ${n}`, "--restart unless-stopped", ...ports, "--env-file /root/.app-env", `--volumes-from ${n}-old`, ...(app.dockerArgs ? [app.dockerArgs] : []), app.image].join(" ");
    return [
      `docker pull -q ${app.image} >/dev/null`,
      `if [ "$(docker inspect -f '{{.Image}}' ${n})" = "$(docker image inspect -f '{{.Id}}' ${app.image})" ]; then echo 'Already up to date.'; exit 0; fi`,
      keepEnv,
      `docker stop ${n} >/dev/null && docker rename ${n} ${n}-old`,
      `if ${run}; then docker rm ${n}-old >/dev/null; rm -f /root/.app-env; docker image prune -f >/dev/null; echo 'Updated.'; else echo 'The new version did not start, so the old one is back.'; docker rm -f ${n} >/dev/null 2>&1; docker rename ${n}-old ${n}; docker start ${n} >/dev/null; rm -f /root/.app-env; exit 1; fi`,
    ].join("; ");
  }
  const dir = composeDir(app);
  return dir ? `cd ${dir} && docker compose pull && docker compose up -d && docker image prune -f >/dev/null && echo Updated.` : undefined;
}

const composeDir = (app: CatalogApp) => (app.kind === "compose" ? /cd (\/opt\/[A-Za-z0-9_-]+)/.exec(app.setup ?? "")?.[1] : undefined);

/** The app's own output, for the Logs panel. */
export function logsCommand(app: CatalogApp): string {
  if (app.kind === "oci") return `docker logs --tail 200 ${app.id} 2>&1`;
  const dir = /cd (\/opt\/[A-Za-z0-9_-]+)/.exec(app.setup ?? "")?.[1];
  return dir ? `cd ${dir} && docker compose logs --no-color --tail 200 2>&1` : "journalctl -n 200 --no-pager 2>&1";
}

/** Waits up to 90 seconds for the container's network before the setup downloads anything. */
export const WAIT_FOR_NETWORK = "timeout 90 sh -c 'until getent hosts get.docker.com >/dev/null; do sleep 2; done'";

/** Runs first in every app container: wait for the network, then add curl, which the plain Debian template lacks. */
export const PREPARE = `${WAIT_FOR_NETWORK} && (command -v curl >/dev/null || (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates))`;

/**
 * What the root helper on the node may run inside each app's container, written to catalog.json at deploy time.
 * {{WEB_PORT}} is filled in by the helper with a checked number.
 */
export interface HelperApp {
  name: string;
  dataPath?: string;
  webPort?: number;
  setup: string;
  /** The same setup, reading a chosen password from /root/.app-password. */
  setupWithPassword?: string;
  passwordMin?: number;
  logs: string;
  check?: string;
  update?: string;
}

/** Where store apps' compose files come from. The helper only ever fetches from here. */
export const CASAOS_RAW = "https://raw.githubusercontent.com/IceWhaleTech/CasaOS-AppStore/main/Apps";

/**
 * The helper's recipe for any CasaOS store app: fetch its compose file from the store into /opt/app, give it the
 * variables CasaOS apps expect, and start it. {{STORE_KEY}} and {{APP_ID}} are filled in by the helper with checked
 * values. Exported for tests.
 */
export function casaosHelperApp(): HelperApp {
  const dir = "/opt/app";
  const setup = [
    INSTALL_DOCKER,
    `mkdir -p ${dir}`,
    `cd ${dir}`,
    `curl -fsSL -o docker-compose.yml ${CASAOS_RAW}/{{STORE_KEY}}/docker-compose.yml`,
    "echo PUID=1000 > .env",
    "echo PGID=1000 >> .env",
    "echo TZ=$(cat /etc/timezone 2>/dev/null || echo UTC) >> .env",
    "echo AppID={{APP_ID}} >> .env",
    "docker compose up -d",
  ].join(" && ");
  return {
    name: "{{STORE_KEY}}",
    setup: `${PREPARE} && ${setup}`,
    logs: `cd ${dir} && docker compose logs --no-color --tail 200 2>&1`,
    check: `cd ${dir} && docker compose pull -q >/dev/null 2>&1; for c in $(docker compose ps -q); do i=$(docker inspect -f '{{.Config.Image}}' $c); if [ "$(docker inspect -f '{{.Image}}' $c)" != "$(docker image inspect -f '{{.Id}}' $i)" ]; then echo UPDATE; exit 0; fi; done; echo CURRENT`,
    update: `cd ${dir} && docker compose pull && docker compose up -d --remove-orphans && docker image prune -f`,
  };
}

export function helperCatalog(): Record<string, HelperApp> {
  const out: Record<string, HelperApp> = { __casaos: casaosHelperApp() };
  for (const app of CATALOG) {
    if (app.kind === "vm-iso") continue;
    const inside = app.kind === "oci" ? dockerSetup(app, "{{WEB_PORT}}") : (app.setup ?? "");
    if (!inside) continue;
    out[app.id] = { name: app.name, dataPath: app.dataPath, webPort: app.web?.port, setup: `${PREPARE} && ${inside}`, logs: logsCommand(app), check: checkCommand(app), update: updateCommand(app) };
    if (app.password && app.kind === "oci") {
      out[app.id].setupWithPassword = `${PREPARE} && ${dockerSetup(app, "{{WEB_PORT}}", { password: true })}`;
      out[app.id].passwordMin = app.password.min;
    }
  }
  return out;
}

export function appUrl(app: CatalogApp, ip: string | undefined, port?: number): string | undefined {
  if (!app.web || !ip) return undefined;
  const p = port ?? app.web.port;
  const def = (app.web.scheme === "http" && p === 80) || (app.web.scheme === "https" && p === 443);
  return `${app.web.scheme}://${ip}${def ? "" : `:${p}`}${app.web.path ?? ""}`;
}

/** Recognise well-known apps in guests Steroids didn't install, by tag or name. */
export function guessApp(name: string, tags: string[]): CatalogApp | undefined {
  for (const t of tags) {
    const m = /^app-(.+)$/.exec(t);
    if (m && CATALOG_BY_ID[m[1]]) return CATALOG_BY_ID[m[1]];
  }
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return CATALOG.find((a) => {
    const k = a.id.replace(/[^a-z0-9]/g, "");
    return n === k || n.startsWith(k) || n.includes(a.name.toLowerCase().replace(/[^a-z0-9]/g, ""));
  });
}
