/** The Proxmox user, role and token this dashboard runs as. Shared by the automatic setup and the manual steps. */

export const DASHBOARD_USER = "dashboard@pve";
export const DASHBOARD_ROLE = "Dashboard";
export const DASHBOARD_TOKEN = "web";

/** Enough to watch the host, run and create machines and use storage. Nothing that changes users or the host itself. */
export const DASHBOARD_PRIVS = [
  "Sys.Audit",
  "Sys.Modify",
  // Downloads onto the host: app images, templates and ISOs (Proxmox 8.2+ checks this separately).
  "Sys.AccessNetwork",
  "VM.Audit",
  "VM.PowerMgmt",
  "VM.Allocate",
  "VM.Config.CPU",
  "VM.Config.Memory",
  "VM.Config.Disk",
  "VM.Config.Network",
  "VM.Config.Options",
  "VM.Config.CDROM",
  "VM.Config.HWType",
  "VM.GuestAgent.Audit",
  // The screen of a machine, shown inside the dashboard (installers like TrueNAS's need it).
  "VM.Console",
  // "Back up now" on a machine (Proxmox's vzdump).
  "VM.Backup",
  "Datastore.Audit",
  "Datastore.AllocateSpace",
  "Datastore.AllocateTemplate",
  "SDN.Use",
];

export const TOKEN_STEPS = `pveum user add ${DASHBOARD_USER} --comment "Home dashboard"
pveum role add ${DASHBOARD_ROLE} --privs "${DASHBOARD_PRIVS.join(",")}"
pveum acl modify / --users ${DASHBOARD_USER} --roles ${DASHBOARD_ROLE}
pveum user token add ${DASHBOARD_USER} ${DASHBOARD_TOKEN} --privsep 0`;

/** A Proxmox web interface found on the local network. */
export interface FoundHost {
  /** `192.168.1.10:8006` */
  host: string;
  /** Node name from the login page, when it shows one. */
  name?: string;
  /** SHA-256 fingerprint of its certificate, as Proxmox shows it under System > Certificates. */
  fingerprint: string;
  selfSigned: boolean;
}
