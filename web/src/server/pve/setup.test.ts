import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { candidateAddresses } = await import("./setup");

type Ifaces = Parameters<typeof candidateAddresses>[0];
const iface = (address: string, cidr: string) => ({ address, cidr, family: "IPv4", internal: false, netmask: "", mac: "" });

describe("network scan range", () => {
  it("scans a whole /22 and starts with this machine", () => {
    const list = candidateAddresses({ "Wi-Fi": [iface("192.168.68.51", "192.168.68.51/22")] } as unknown as Ifaces);
    expect(list[0]).toBe("127.0.0.1");
    expect(list).toContain("192.168.68.53");
    expect(list).toContain("192.168.71.254");
    expect(list).not.toContain("192.168.68.0");
    expect(list).toHaveLength(1 + 1022);
  });

  it("shrinks big subnets to the /24 it's in and skips virtual adapters", () => {
    const list = candidateAddresses({
      Ethernet: [iface("10.20.5.9", "10.20.5.9/16")],
      "vEthernet (Default Switch)": [iface("172.29.144.1", "172.29.144.1/20")],
    } as unknown as Ifaces);
    expect(list).toHaveLength(1 + 254);
    expect(list).toContain("10.20.5.1");
    expect(list.some((a) => a.startsWith("172.29."))).toBe(false);
  });
});
