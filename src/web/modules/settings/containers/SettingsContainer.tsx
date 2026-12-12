import type { ReactNode } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { pageLocation, type Page } from "../../../../shared/route.js";
import { useThemeState } from "@/components/ThemeProvider";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { playChime } from "@/components/ui/hooks/chime";
import { SettingsPanelLayout } from "@/components/SettingsPanelLayout";
import { SettingsFrame } from "@/modules/settings/components/SettingsFrame";
import { SettingsPanel } from "@/modules/settings/components/SettingsPanel";
import { SettingsPagePanel } from "@/modules/settings/components/SettingsPagePanel";
import { AboutContainer } from "@/modules/settings/containers/AboutContainer";
import { AboutYouContainer } from "@/modules/settings/containers/AboutYouContainer";
import { AppearanceContainer } from "@/modules/settings/containers/AppearanceContainer";
import { BoardContainer } from "@/modules/settings/containers/BoardContainer";
import { ChatSettingsContainer } from "@/modules/settings/containers/ChatSettingsContainer";
import { NotificationsContainer } from "@/modules/settings/containers/NotificationsContainer";
import { RemoteContainer } from "@/modules/settings/containers/RemoteContainer";
import { UsageThresholdsContainer } from "@/modules/settings/containers/UsageThresholdsContainer";
import { UpdatesContainer } from "@/modules/settings/containers/UpdatesContainer";
import {
  settingsTabFrom,
  type SettingsTab,
} from "@/modules/settings/domain/settings-tab";

export interface PageSlot {
  header: ReactNode;
  page: ReactNode;
}

interface SettingsContainerProps {
  tabId: string | undefined;
  connections: ReactNode;
  playbooks: PageSlot;
  archive: PageSlot;
  workspaces: PageSlot;
  accounts: PageSlot;
}

export function SettingsContainer({
  tabId,
  connections,
  playbooks,
  archive,
  workspaces,
  accounts,
}: SettingsContainerProps) {
  const { appStore } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const tunnelState = useAppStore(appStore, (s) => s.tunnelState);
  const soundEnabled = useAppStore(appStore, (s) => s.soundEnabled);
  const boardKey = useAppStore(appStore, (s) => s.board);
  const { preference, setPreference } = useThemeState();
  const navigate = (page: Page, id?: string, replace?: boolean) =>
    void router.navigate({
      href: pageLocation({ page, id }, boardKey),
      replace,
    });
  const onSaved = () => appStore.notice("Settings saved.");
  const pageHeaders: Partial<Record<SettingsTab, ReactNode>> = {
    playbooks: playbooks.header,
    archive: archive.header,
    workspaces: workspaces.header,
    accounts: accounts.header,
  };

  return (
    <SettingsFrame
      tabId={tabId}
      onTabChange={(tab) => navigate("settings", tab, true)}
      titleAside={pageHeaders[settingsTabFrom(tabId)]}
    >
      <SettingsPanel tab="connections">{connections}</SettingsPanel>
      <SettingsPanel tab="board">
        <BoardContainer onSaved={onSaved} />
      </SettingsPanel>
      <SettingsPanel tab="chats">
        <ChatSettingsContainer onSaved={onSaved} />
      </SettingsPanel>
      <SettingsPanel tab="accounts" mountWhenActive>
        <SettingsPagePanel page={accounts.page}>
          <SettingsPanelLayout>
            <UsageThresholdsContainer onSaved={onSaved} />
          </SettingsPanelLayout>
        </SettingsPagePanel>
      </SettingsPanel>
      <SettingsPanel tab="playbooks" mountWhenActive>
        <SettingsPagePanel page={playbooks.page} />
      </SettingsPanel>
      <SettingsPanel tab="appearance">
        <AppearanceContainer
          themePreference={preference}
          onThemePreferenceChange={setPreference}
          onSaved={onSaved}
        />
      </SettingsPanel>
      <SettingsPanel tab="notifications">
        <NotificationsContainer
          soundEnabled={soundEnabled}
          onToggleSound={appStore.setSoundEnabled}
          onPlayChime={playChime}
        />
      </SettingsPanel>
      <SettingsPanel tab="remote">
        <RemoteContainer tunnelState={tunnelState} />
      </SettingsPanel>
      <SettingsPanel tab="workspaces" mountWhenActive>
        <SettingsPagePanel page={workspaces.page} />
      </SettingsPanel>
      <SettingsPanel tab="archive" mountWhenActive>
        <SettingsPagePanel page={archive.page} />
      </SettingsPanel>
      <SettingsPanel tab="about-you">
        <AboutYouContainer onSaved={onSaved} />
      </SettingsPanel>
      <SettingsPanel tab="updates">
        <UpdatesContainer />
      </SettingsPanel>
      <SettingsPanel tab="about">
        <AboutContainer />
      </SettingsPanel>
    </SettingsFrame>
  );
}
