import { SettingsPanelLayout } from "@/components/SettingsPanelLayout";
import { UpdatesSection } from "@/modules/settings/components/UpdatesSection";
import { runPhaseFrom } from "@/modules/settings/domain/update-run";
import {
  useUpdateSettingsQuery,
  useSaveUpdateSettings,
  useRunUpdateMutation,
  useUpdateStatusQuery,
} from "@/queries/update-queries";

export function UpdatesContainer() {
  const status = useUpdateStatusQuery();
  const settings = useUpdateSettingsQuery();
  const save = useSaveUpdateSettings();
  const run = useRunUpdateMutation();

  return (
    <SettingsPanelLayout>
      <UpdatesSection
        settings={settings.data}
        settingsError={settings.isError}
        saving={save.isPending}
        saveError={save.isError || save.data?.ok === false}
        onModeChange={(value) => save.mutate(value)}
        status={status.data}
        loadError={status.isError}
        phase={runPhaseFrom({
          pending: run.isPending,
          failed: run.isError,
          result: run.data,
        })}
        onRunUpdate={() => run.mutate()}
      />
    </SettingsPanelLayout>
  );
}
