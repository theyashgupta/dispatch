import {
  Archive,
  Bell,
  ClipboardList,
  Columns3,
  Download,
  FolderGit2,
  Gauge,
  Globe,
  Info,
  MessagesSquare,
  Palette,
  Plug,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SettingsTab } from "@/modules/settings/domain/settings-tab";

export const SETTINGS_SECTIONS: {
  id: SettingsTab;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "connections", label: "Connections", icon: Plug },
  { id: "board", label: "Board", icon: Columns3 },
  { id: "chats", label: "Chats", icon: MessagesSquare },
  { id: "accounts", label: "Accounts and usage", icon: Gauge },
  { id: "playbooks", label: "Playbooks", icon: ClipboardList },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "remote", label: "Remote access", icon: Globe },
  { id: "workspaces", label: "Workspaces", icon: FolderGit2 },
  { id: "archive", label: "Archive", icon: Archive },
  { id: "about-you", label: "About you", icon: UserRound },
  { id: "updates", label: "Updates", icon: Download },
  { id: "about", label: "About", icon: Info },
];

export function SettingsSidebar() {
  return (
    <nav
      aria-label="Settings sections"
      className="flex w-(--orca-nav-width) max-w-[80vw] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-sidebar p-4"
    >
      <TabsList className="h-auto w-full gap-0.5 bg-transparent p-0">
        {SETTINGS_SECTIONS.map(({ id, label, icon: Icon }) => (
          <TabsTrigger
            key={id}
            value={id}
            className="h-auto flex-none p-2 data-[state=active]:bg-card"
          >
            <Icon aria-hidden="true" />
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </nav>
  );
}
