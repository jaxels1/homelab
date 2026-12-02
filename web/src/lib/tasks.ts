/** Plain-language titles for Proxmox task types. Shared by the demo lab and the real adapter. */

const VERB: Record<string, string> = {
  qmstart: "Start",
  vzstart: "Start",
  qmshutdown: "Shut down",
  vzshutdown: "Shut down",
  qmstop: "Force stop",
  vzstop: "Force stop",
  qmreboot: "Restart",
  vzreboot: "Restart",
  qmreset: "Reset",
  qmcreate: "Create",
  vzcreate: "Create",
  qmdestroy: "Delete",
  vzdestroy: "Delete",
  vzdump: "Back up",
  qmsnapshot: "Snapshot",
  vzsnapshot: "Snapshot",
  qmrollback: "Roll back",
  vzrollback: "Roll back",
  qmclone: "Clone",
  vzclone: "Clone",
  qmmigrate: "Move",
  vzmigrate: "Move",
  qmconfig: "Change settings of",
  vzconfig: "Change settings of",
  install: "Install",
};

const FIXED: Record<string, string> = {
  aptupdate: "Check for updates",
  srvreload: "Reload a service",
  srvrestart: "Restart a service",
  startall: "Start guests after boot",
  stopall: "Stop guests for shutdown",
  download: "Download a file",
  imgdel: "Delete a file",
  aptinstall: "Install packages",
  vncproxy: "Open a console",
  vncshell: "Open the host shell",
  termproxy: "Open a console",
  spiceproxy: "Open a console",
  "oci-pull": "Download an app image",
};

export function taskTitle(type: string, target: string | undefined, name?: string): string {
  if (FIXED[type]) return FIXED[type];
  const verb = VERB[type];
  const what = name ?? (target ? `guest ${target}` : "");
  if (verb) {
    if (type === "vzdump" && !target) return "Back up all guests";
    return what ? `${verb} ${what}` : verb;
  }
  const words = type.replace(/[-_]+/g, " ");
  return what ? `${words[0].toUpperCase()}${words.slice(1)}: ${what}` : `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}`;
}

/** Parse the node out of a Proxmox UPID: `UPID:node:pid:pstart:starttime:type:id:user:` */
export function parseUpid(upid: string): { node: string; type: string; id: string; user: string; start: number } | null {
  const p = upid.split(":");
  if (p[0] !== "UPID" || p.length < 8) return null;
  return { node: p[1], type: p[5], id: p[6], user: p[7], start: parseInt(p[4], 16) };
}
