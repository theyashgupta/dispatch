import {
  Archive,
  ClipboardList,
  Gauge,
  HardDrive,
  Inbox,
  Kanban,
  KeyRound,
  LayoutGrid,
  MessageCircleQuestion,
  Network,
  Settings,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import type { ComponentType } from "react";
import type { Page } from "../../../../shared/route.js";
import { sourceMark } from "@/components/badges";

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
  errors: sourceMark("sentry"),
  meetings: sourceMark("meeting"),
  calendar: sourceMark("calendar"),
  slack: sourceMark("slack"),
  workspaces: HardDrive,
  flow: Workflow,
  boards: LayoutGrid,
  dashboard: Gauge,
  orchestrator: Network,
  settings: Settings,
  "board-settings": Settings,
};

interface NavIconProps {
  page: Page;
}

export function NavIcon({ page }: NavIconProps) {
  const Icon = NAV_ICON[page];
  return <Icon size={16} />;
}
