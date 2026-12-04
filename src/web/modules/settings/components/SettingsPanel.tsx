import type { ReactNode } from "react";
import { TabsContent } from "@/components/ui/tabs";
import type { SettingsTab } from "@/modules/settings/domain/settings-tab";

interface SettingsPanelProps {
  tab: SettingsTab;
  mountWhenActive?: boolean;
  children: ReactNode;
}

export function SettingsPanel({
  tab,
  mountWhenActive = false,
  children,
}: SettingsPanelProps) {
  return (
    <TabsContent
      value={tab}
      forceMount={mountWhenActive ? undefined : true}
      className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
    >
      {children}
    </TabsContent>
  );
}
