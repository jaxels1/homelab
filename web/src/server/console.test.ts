import { describe, expect, it } from "vitest";
import { DASHBOARD_PRIVS } from "@/lib/access";

// The front door on the node is plain JS; import it the way node would.
const serve = (await import("../../deploy/serve.mjs")) as {
  consoleTarget: (url: string | undefined) => string | null;
  sameOrigin: (origin: string | undefined, host: string | undefined) => boolean;
};

const TICKET = "PVEVNC:6751A2B3::abcDEF+/xyz0123456789==";

describe("machine screens through the front door", () => {
  it("passes a well-formed console path on to Proxmox's websocket", () => {
    const q = new URLSearchParams({ port: "5900", vncticket: TICKET });
    expect(serve.consoleTarget(`/console-ws/pve/qemu/105?${q}`)).toBe(
      `/api2/json/nodes/pve/qemu/105/vncwebsocket?port=5900&vncticket=${encodeURIComponent(TICKET)}`,
    );
    expect(serve.consoleTarget(`/console-ws/node-2/lxc/9001?${q}`)).toContain("/nodes/node-2/lxc/9001/");
  });

  it("refuses anything that could reach other parts of Proxmox", () => {
    const ok = new URLSearchParams({ port: "5900", vncticket: TICKET });
    for (const bad of [
      `/console-ws/pve/qemu/105/../../access?${ok}`,
      `/console-ws/pve/storage/105?${ok}`,
      `/console-ws/pve/qemu/abc?${ok}`,
      `/console-ws/pve/qemu/105?port=22&vncticket=${encodeURIComponent(TICKET)}`,
      `/console-ws/pve/qemu/105?port=5900&vncticket=${encodeURIComponent("PVEVNC:x\r\nX-Evil: 1")}`,
      `/console-ws/pve/qemu/105?port=5900&vncticket=PVE%3Aroot`,
      `/console-ws/pve/qemu/105?port=5900`,
      "/api2/json/nodes",
      undefined,
    ])
      expect(serve.consoleTarget(bad)).toBeNull();
  });

  it("only lets the dashboard's own pages open a screen", () => {
    expect(serve.sameOrigin("https://192.168.1.5:8443", "192.168.1.5:8443")).toBe(true);
    expect(serve.sameOrigin("https://evil.example", "192.168.1.5:8443")).toBe(false);
    expect(serve.sameOrigin(undefined, "192.168.1.5:8443")).toBe(false);
    expect(serve.sameOrigin("null", "192.168.1.5:8443")).toBe(false);
  });

  it("asks for the console permission when it sets up the token", () => {
    expect(DASHBOARD_PRIVS).toContain("VM.Console");
  });
});
