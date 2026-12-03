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
  vzrestore: "Restore",
  qmrestore: "Restore",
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
  startall: "Start machines after boot",
  stopall: "Stop machines for shutdown",
  download: "Download a file",
  imgdel: "Delete a file",
  aptinstall: "Install packages",
  vncproxy: "Open a console",
  vncshell: "Open the server command line",
  termproxy: "Open a console",
  spiceproxy: "Open a console",
  "oci-pull": "Download an app image",
};

export function taskTitle(type: string, target: string | undefined, name?: string): string {
  if (FIXED[type]) return FIXED[type];
  const verb = VERB[type];
  const what = name ?? (target ? `machine ${target}` : "");
  if (verb) {
    if (type === "vzdump" && !target) return "Scheduled backup";
    return what ? `${verb} ${what}` : verb;
  }
  const words = type.replace(/[-_]+/g, " ");
  return what ? `${words[0].toUpperCase()}${words.slice(1)}: ${what}` : `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}`;
}

/** What a Proxmox failure message means, in plain words, with what to do. Undefined when it's not a known kind. */
export function explainFailure(exit: string | undefined): string | undefined {
  if (!exit) return undefined;
  const e = exit.toLowerCase();
  if (/i\/o error|input\/output error|read-only file system/.test(e)) return "A disk couldn't be written to. It may be failing: check Storage.";
  if (/no space left|not enough space|out of space|quota exceeded|disk full/.test(e)) return "A disk ran out of space. Free some up or pick a different place to keep it.";
  if (/out of memory|cannot allocate memory|oom/.test(e)) return "The server ran out of memory. Stop another machine or pick a smaller size.";
  // vzdump allows one backup at a time per node; a second waits for the lock and gives up.
  if (/vzdump\.lock/.test(e)) return "Another backup was already running. Try again once it's done.";
  if (/backup limit exceeded|max-protected-backups|protected backups/.test(e)) return "There are already as many kept backups as this storage allows. Remove an old one in Proxmox, then try again.";
  if (/timeout|timed out|got timeout/.test(e)) return "It took too long and gave up. Try again; if it keeps happening, restart the machine.";
  if (/permission|not allowed|403|forbidden/.test(e)) return "The dashboard isn't allowed to do that on this server.";
  if (/could not resolve|name resolution|network is unreachable|connection refused|unable to connect|no route to host/.test(e)) return "Couldn't reach the internet or the other machine. Check the network, then try again.";
  if (/already running/.test(e)) return "It was already running.";
  if (/interrupted by signal|received interrupt/.test(e)) return "It was called off before it finished, by Force stop or from Proxmox.";
  if (/\blocked\b|can.t lock|lock file/.test(e)) return "Something else was already changing this machine. Wait a minute and try again.";
  return undefined;
}

/** Parse the node out of a Proxmox UPID: `UPID:node:pid:pstart:starttime:type:id:user:` */
export function parseUpid(upid: string): { node: string; type: string; id: string; user: string; start: number } | null {
  const p = upid.split(":");
  if (p[0] !== "UPID" || p.length < 8) return null;
  return { node: p[1], type: p[5], id: p[6], user: p[7], start: parseInt(p[4], 16) };
}
