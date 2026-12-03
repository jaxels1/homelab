import { describe, expect, it } from "vitest";
import { explainFailure, taskTitle } from "./tasks";

describe("task wording", () => {
  it("names tasks without Proxmox words", () => {
    expect(taskTitle("vzdump", undefined)).toBe("Scheduled backup");
    expect(taskTitle("qmstart", "100")).toBe("Start machine 100");
    expect(taskTitle("qmstart", "100", "Home Assistant")).toBe("Start Home Assistant");
    expect(taskTitle("startall", undefined)).toBe("Start machines after boot");
  });

  it("explains common failures in plain words", () => {
    expect(explainFailure("job errors: nas-backup: unable to write to tank: I/O error on sdb")).toMatch(/disk couldn't be written/);
    expect(explainFailure("mkdir /var/lib/x: No space left on device")).toMatch(/ran out of space/);
    expect(explainFailure("got timeout")).toMatch(/too long/);
    expect(explainFailure("interrupted by signal")).toMatch(/called off/);
    expect(explainFailure("can't acquire lock '/var/run/vzdump.lock' - got timeout")).toMatch(/Another backup/);
    expect(explainFailure("can't lock file '/var/lock/qemu-server/lock-100.conf' - got timeout")).toMatch(/too long/);
    expect(explainFailure("CT 101 is locked (backup)")).toMatch(/Something else/);
    expect(explainFailure("unexpected status")).toBeUndefined();
    expect(explainFailure(undefined)).toBeUndefined();
  });

  it("doesn't mistake ordinary words for a lock", () => {
    expect(explainFailure("block device busy")).toBeUndefined();
  });
});
