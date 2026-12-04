import type { ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";
import { useIsMobile } from "@/components/ui/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { SettingsSectionSelect } from "@/modules/settings/components/SettingsSectionSelect";
import {
  SETTINGS_SECTIONS,
  SettingsSidebar,
} from "@/modules/settings/components/SettingsSidebar";
import {
  settingsTabFrom,
  type SettingsTab,
} from "@/modules/settings/domain/settings-tab";

interface SettingsFrameProps {
  tabId: string | undefined;
  onTabChange: (tab: SettingsTab) => void;
  titleAside?: ReactNode;
  children: ReactNode;
}

export function SettingsFrame({
  tabId,
  onTabChange,
  titleAside,
  children,
}: SettingsFrameProps) {
  const tab = settingsTabFrom(tabId);
  const mobile = useIsMobile();
  const active =
    SETTINGS_SECTIONS.find((section) => section.id === tab) ??
    SETTINGS_SECTIONS[0];

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => onTabChange(settingsTabFrom(value))}
      orientation="vertical"
      className={cn(
        "min-h-0 flex-1 gap-0 bg-background",
        mobile ? "flex-col" : "flex-row",
      )}
    >
      {mobile ? (
        <SettingsSectionSelect
          tab={tab}
          onTabChange={(value) => onTabChange(settingsTabFrom(value))}
        />
      ) : (
        <SettingsSidebar />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-4 pt-6 md:px-8">
          <h2 className="m-0 font-sans text-(length:--font-heading) font-semibold text-foreground">
            {active.label}
          </h2>
          {titleAside}
        </div>
        {children}
      </div>
    </Tabs>
  );
}
