import type { InstallRequest } from "@/lib/types";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { int, nodeName, str } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Choices for the install drawer: machines, storage, bridges, shared folders. */
export const GET = route(async (req) => (await getAdapter()).installOptions(str(new URL(req.url).searchParams.get("app"), "App", 60)));

export const POST = route(async (req) => {
  const b = await readJson<InstallRequest>(req);
  const clean: InstallRequest = {
    app: str(b.app, "App", 60),
    name: str(b.name, "Name", 40),
    node: nodeName(b.node),
    storage: str(b.storage, "Storage", 64),
    cores: int(b.cores, "Cores"),
    memoryMB: int(b.memoryMB, "Memory"),
    diskGB: int(b.diskGB, "Disk"),
    webPort: b.webPort != null ? int(b.webPort, "Port") : undefined,
    vmid: b.vmid != null ? int(b.vmid, "ID") : undefined,
    bridge: b.bridge ? str(b.bridge, "Bridge", 32) : undefined,
    ip: b.ip ? str(b.ip, "Address", 40) : undefined,
    gateway: b.gateway ? str(b.gateway, "Gateway", 40) : undefined,
    onboot: b.onboot !== false,
    share: b.share?.id ? { id: str(b.share.id, "Shared folder", 120), path: str(b.share.path, "Mount path", 200) } : undefined,
    password: typeof b.password === "string" && b.password ? str(b.password, "Password", 128) : undefined,
    iso: b.iso ? str(b.iso, "ISO", 300) : undefined,
    isoUrl: b.isoUrl ? str(b.isoUrl, "ISO link", 1000) : undefined,
    dataDiskGB: b.dataDiskGB != null ? int(b.dataDiskGB, "Disk for files") : undefined,
  };
  return (await getAdapter()).install(clean);
});
