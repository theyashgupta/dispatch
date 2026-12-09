import {
  Archive,
  ClipboardList,
  HardDrive,
  Inbox,
  Kanban,
  KeyRound,
  LayoutGrid,
  MessageCircleQuestion,
  Settings,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import type { ComponentType } from "react";
import type { Page } from "../../../../shared/route.js";
import { sourceMark } from "@/components/badges";
import { cn } from "@/lib/utils";

export const NAV_ICON: Record<Page, ComponentType<{ size?: number }>> = {
  today: Sun,
  inbox: Inbox,
  ask: MessageCircleQuestion,
  board: Kanban,
  tickets: sourceMark("linear"),
  accounts: Users,
  playbooks: ClipboardList,
  vault: KeyRound,
  archive: Archive,
  "pull-requests": sourceMark("github"),
  meetings: sourceMark("meeting"),
  calendar: sourceMark("calendar"),
  workspaces: HardDrive,
  flow: Workflow,
  boards: LayoutGrid,
  settings: Settings,
  "board-settings": Settings,
};

export const NAV_HUE: Record<Page, string> = {
  today: "text-(--icon-yellow)",
  inbox: "text-(--icon-cyan)",
  ask: "text-(--icon-vermilion)",
  board: "text-(--icon-teal)",
  tickets: "text-(--icon-indigo)",
  accounts: "text-(--icon-mauve)",
  playbooks: "text-(--icon-green)",
  vault: "text-(--icon-orange)",
  archive: "text-(--icon-gray)",
  "pull-requests": "text-(--icon-blue)",
  meetings: "text-(--icon-purple)",
  calendar: "text-(--icon-orange)",
  workspaces: "text-(--icon-mauve)",
  flow: "text-(--icon-teal)",
  boards: "text-(--icon-green)",
  settings: "text-(--icon-pink)",
  "board-settings": "text-(--icon-pink)",
};

interface NavIconProps {
  page: Page;
  active?: boolean;
}

export function NavIcon({ page, active = false }: NavIconProps) {
  const Icon = NAV_ICON[page];
  return (
    <span className={cn("inline-flex shrink-0", !active && NAV_HUE[page])}>
      <Icon size={16} />
    </span>
  );
}
