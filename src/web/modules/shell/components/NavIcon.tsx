import {
  Archive,
  ClipboardList,
  HardDrive,
  Inbox,
  Kanban,
  KeyRound,
  LayoutGrid,
  MessageCircleQuestion,
  MessageSquarePlus,
  MessagesSquare,
  Settings,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import type { ComponentType } from "react";
import type { Page } from "../../../../shared/route.js";
import { sourceMark } from "@/components/badges";
import { GranolaIcon } from "@/components/icons/brands/GranolaMark";

export const NAV_ICON: Record<Page, ComponentType<{ size?: number }>> = {
  today: Sun,
  inbox: Inbox,
  ask: MessageCircleQuestion,
  chat: MessageSquarePlus,
  chats: MessagesSquare,
  board: Kanban,
  tickets: sourceMark("linear"),
  accounts: Users,
  playbooks: ClipboardList,
  vault: KeyRound,
  archive: Archive,
  "pull-requests": sourceMark("github"),
  meetings: GranolaIcon,
  calendar: sourceMark("calendar"),
  workspaces: HardDrive,
  flow: Workflow,
  boards: LayoutGrid,
  settings: Settings,
  "board-settings": Settings,
};

interface NavIconProps {
  page: Page;
}

export const NAV_MARK_TONE: Partial<Record<Page, string>> = {
  tickets: "text-(--mark-linear)",
  "pull-requests": "text-(--mark-github)",
};

export function NavIcon({ page }: NavIconProps) {
  const Icon = NAV_ICON[page];
  const tone = NAV_MARK_TONE[page];
  if (tone === undefined) return <Icon size={16} />;
  return (
    <span className={`inline-flex shrink-0 ${tone}`}>
      <Icon size={16} />
    </span>
  );
}
