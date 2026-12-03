import { describe, expect, it } from "vitest";
import { casaosHelperApp, CASAOS_RAW, helperCatalog } from "@/lib/catalog";
import { fromCompose, plain, storeId, storeSizes, tagline } from "./store/casaos";

const COMPOSE = `
name: upload-assistant
services:
  upload-assistant:
    image: ghcr.io/example/app:v4.9
    ports:
      - target: 5000
        published: "5000"
        protocol: tcp
      - "6881:6881/udp"
x-casaos:
  main: upload-assistant
  index: /
  port_map: "5000"
  scheme: http
  architectures: [amd64, arm64]
  category: AI
  icon: https://cdn.jsdelivr.net/gh/IceWhaleTech/CasaOS-AppStore@main/Apps/UploadAssistant/icon.png
  title:
    en_US: Upload Assistant
  tagline:
    en_US: Prepare and upload releases
  description:
    en_US: |
      First paragraph about it.

      Second paragraph.
  tips:
    before_install:
      en_us: |
        Open the app log and copy the one-time setup code.
`;

describe("CasaOS store apps", () => {
  it("turns a store compose file into an app the dashboard can show and install", () => {
    const a = fromCompose("UploadAssistant", COMPOSE)!;
    expect(a).toMatchObject({
      id: "casaos-uploadassistant",
      name: "Upload Assistant",
      tagline: "Prepare and upload releases",
      description: "First paragraph about it.",
      category: "ai",
      kind: "compose",
      source: "casaos",
      storeKey: "UploadAssistant",
      web: { port: 5000, scheme: "http" },
      note: "Open the app log and copy the one-time setup code.",
    });
    expect(a.ports).toEqual([
      { port: 5000, protocol: "tcp", label: "App" },
      { port: 6881, protocol: "udp", label: "App" },
    ]);
  });

  it("skips apps that don't run on a PC-style CPU, and files that aren't compose", () => {
    expect(fromCompose("ArmOnly", COMPOSE.replace("[amd64, arm64]", "[arm64]"))).toBeNull();
    expect(fromCompose("Broken", "services: [")).toBeNull();
    expect(fromCompose("Gateway-go", COMPOSE)).toBeNull();
    expect(fromCompose("Empty", "x-casaos: {}")).toBeNull();
  });

  it("sizes store apps by what they do", () => {
    expect(storeSizes("developer", 1).standard).toEqual({ cores: 1, memoryMB: 1024, diskGB: 8 });
    expect(storeSizes("ai", 1).standard.memoryMB).toBe(4096);
    expect(storeSizes("home", 3).standard.memoryMB).toBe(2048);
    expect(fromCompose("UploadAssistant", COMPOSE)!.resources.standard.memoryMB).toBe(4096);
  });

  it("skips a markdown heading at the top of a description", () => {
    const md = COMPOSE.replace("First paragraph about it.", "## **About**\n      Real first line.");
    expect(fromCompose("UploadAssistant", md)!.description).toBe("Real first line.");
  });

  it("shows store tips as plain words, not markdown", () => {
    expect(plain("**Usage Tips** See the [official docs](https://x.y/z) for more.\n\n- one\n- two")).toBe(
      "Usage Tips See the official docs for more. one two",
    );
  });

  it("gives store apps ids that fit Proxmox tags and the helper", () => {
    expect(storeId("Calibre-web")).toBe("casaos-calibre-web");
    expect(storeId("Some.App_2")).toBe("casaos-some-app-2");
  });

  it("only ever downloads compose files from the CasaOS store", () => {
    const tpl = casaosHelperApp();
    expect(tpl.setup).toContain(`${CASAOS_RAW}/{{STORE_KEY}}/docker-compose.yml`);
    expect(CASAOS_RAW).toBe("https://raw.githubusercontent.com/IceWhaleTech/CasaOS-AppStore/main/Apps");
    expect(helperCatalog().__casaos).toEqual(tpl);
  });
});

describe("the helper and store apps", async () => {
  const { appFor } = (await import("../../deploy/helper.mjs")) as {
    appFor: (c: Record<string, { setup: string; name: string }>, id: string, key?: string) => { setup: string; name: string } | undefined;
  };
  const catalog = helperCatalog() as unknown as Record<string, { setup: string; name: string }>;

  it("fills in the store app's checked name", () => {
    const a = appFor(catalog, "casaos-calibre-web", "Calibre-web")!;
    expect(a.name).toBe("Calibre-web");
    expect(a.setup).toContain(`${CASAOS_RAW}/Calibre-web/docker-compose.yml`);
    expect(a.setup).toContain("AppID=casaos-calibre-web");
    expect(a.setup).not.toContain("{{");
  });

  it("refuses names that could change the command or don't match the app", () => {
    expect(() => appFor(catalog, "casaos-x", "x; rm -rf /")).toThrow();
    expect(() => appFor(catalog, "casaos-x", "../../evil")).toThrow();
    expect(() => appFor(catalog, "casaos-calibre-web", "Jellyfin")).toThrow();
    expect(appFor(catalog, "__casaos", "Jellyfin")).toBeUndefined();
    expect(appFor(catalog, "jellyfin")?.name).toBe("Jellyfin");
  });
});

describe("store taglines", () => {
  it("fixes known ones, shortens long ones, and fills empty ones from the description", () => {
    expect(tagline("Bazarr", "Letter generators for Sonarr and Radarr", undefined)).toMatch(/subtitles/);
    expect(tagline("X", "Grafana is a complete observability stack that allows you to monitor and analyze metrics, logs and traces. It allows you to query.", undefined)).toBe(
      "Grafana is a complete observability stack that allows you to monitor and analyze metrics, logs and traces",
    );
    expect(tagline("X", "", "A proxy that solves challenges. More text here.")).toBe("A proxy that solves challenges");
    expect(tagline("X", "TAKE YOUR MEDIA ANYWHERE WITH EMBY", "Emby brings your videos together. More.")).toBe("Emby brings your videos together");
    expect(tagline("X", "TAKE YOUR MEDIA ANYWHERE", undefined)).toBe("Take your media anywhere");
    expect(tagline("X", "", undefined)).toBe("From the CasaOS app store");
    expect(tagline("X", "A fancy monitoring tool", undefined)).toBe("A fancy monitoring tool");
  });
});

it("cuts a run-on sentence at a word", () => {
  const long = "The Unifi-controller software is a powerful, enterprise wireless software engine ideal for high-density client deployments requiring low latency.";
  const t = tagline("X", long, undefined);
  expect(t.length).toBeLessThanOrEqual(101);
  expect(t.endsWith("…")).toBe(true);
});
