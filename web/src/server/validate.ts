import "server-only";
import type { GuestAction, GuestRef } from "@/lib/types";
import { parseGuestId } from "./adapter";
import { badRequest } from "./errors";

export function guestRef(id: unknown): GuestRef {
  const r = typeof id === "string" ? parseGuestId(id) : null;
  if (!r) throw badRequest("Name the guest as node/type/id, such as pve/lxc/101.");
  return r;
}

const ACTIONS: GuestAction[] = ["start", "shutdown", "stop", "reboot"];
export function guestAction(a: unknown): GuestAction {
  if (typeof a !== "string" || !ACTIONS.includes(a as GuestAction)) throw badRequest("Action must be start, shutdown, stop or reboot.");
  return a as GuestAction;
}

export function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== "string" || !v.trim()) throw badRequest(`${field} is missing.`);
  if (v.length > max) throw badRequest(`${field} is too long.`);
  return v.trim();
}

export function int(v: unknown, field: string): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n)) throw badRequest(`${field} must be a whole number.`);
  return n;
}

export function nodeName(v: unknown): string {
  const s = str(v, "Node", 63);
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(s)) throw badRequest("That isn't a valid node name.");
  return s;
}
