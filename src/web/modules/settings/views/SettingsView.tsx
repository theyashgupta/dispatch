import type { ReactNode } from "react";
import {
  SettingsContainer,
  type PageSlot,
} from "@/modules/settings/containers/SettingsContainer";

interface SettingsViewProps {
  tabId: string | undefined;
  connections: ReactNode;
  playbooks: PageSlot;
  archive: PageSlot;
  workspaces: PageSlot;
  accounts: PageSlot;
}

export function SettingsView(props: SettingsViewProps) {
  return <SettingsContainer {...props} />;
}
