import { useRef } from "react";
import { UpdateBanner } from "@/modules/shell/components/UpdateBanner";
import { useDismissedUpdate } from "@/modules/shell/hooks/use-dismissed-update";
import {
  useUpdateSettingsQuery,
  useRunUpdateMutation,
  useUpdateStatusQuery,
} from "@/queries/update-queries";

export function UpdateBannerContainer() {
  const settings = useUpdateSettingsQuery();
  const { data: status, isError } = useUpdateStatusQuery(
    settings.data?.updateMode === "idle",
  );
  const update = useRunUpdateMutation();
  const { dismissedVersion, dismiss } = useDismissedUpdate();
  const inFlight = useRef(false);
  if (!settings.data || settings.isError || isError) return null;
  return (
    <UpdateBanner
      mode={
        settings.data.updateMode === "idle" && !settings.data.hasService
          ? "tell"
          : settings.data.updateMode
      }
      status={status ?? null}
      dismissedVersion={dismissedVersion}
      onDismiss={dismiss}
      onRunUpdate={() => {
        if (inFlight.current) return;
        inFlight.current = true;
        update.mutate(undefined, {
          onSettled: () => {
            inFlight.current = false;
          },
        });
      }}
      pending={update.isPending}
      result={update.data}
      failed={update.isError}
    />
  );
}
