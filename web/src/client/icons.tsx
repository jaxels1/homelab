import {
  AppWindow,
  Box,
  Clapperboard,
  Cloud,
  Database,
  FileText,
  Film,
  FolderOpen,
  FolderSync,
  GitBranch,
  Headphones,
  HeartPulse,
  House,
  Images,
  KeyRound,
  Laptop,
  LockKeyhole,
  Monitor,
  Pickaxe,
  Server,
  Share,
  ShieldCheck,
  ShieldHalf,
  Swords,
  Waypoints,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { CATALOG_BY_ID } from "@/lib/catalog";
import type { Guest } from "@/lib/types";

const MAP: Record<string, LucideIcon> = {
  film: Film,
  images: Images,
  clapperboard: Clapperboard,
  headphones: Headphones,
  "folder-open": FolderOpen,
  share: Share,
  database: Database,
  server: Server,
  "folder-sync": FolderSync,
  "shield-check": ShieldCheck,
  "shield-half": ShieldHalf,
  waypoints: Waypoints,
  "lock-keyhole": LockKeyhole,
  "heart-pulse": HeartPulse,
  house: House,
  "key-round": KeyRound,
  cloud: Cloud,
  "file-text": FileText,
  workflow: Workflow,
  "git-branch": GitBranch,
  pickaxe: Pickaxe,
  swords: Swords,
  box: Box,
  monitor: Monitor,
  laptop: Laptop,
  "app-window": AppWindow,
};

export function Glyph({ name, size = 16, className = "glyph" }: { name?: string; size?: number; className?: string }) {
  const I = (name && MAP[name]) || Box;
  return (
    <span className={className} aria-hidden="true">
      <I size={size} strokeWidth={1.75} />
    </span>
  );
}

export function guestIcon(g: Pick<Guest, "app" | "type">): string {
  const a = g.app?.id ? CATALOG_BY_ID[g.app.id] : undefined;
  return a?.icon ?? (g.type === "qemu" ? "monitor" : "box");
}
