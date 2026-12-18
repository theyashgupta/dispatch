import { restartFeature } from "../../../../shared/server-version.js";
import { useRestartSession } from "@/modules/detail/queries/detail-queries";
import type { Card } from "../../../../shared/types.js";
import type { ComposerModel } from "../../../../shared/model-picker.js";

/** Offer a restart only for a live process missing a chat feature. */
export function useSessionRestart(
  card: Card,
  live: boolean,
  model: ComposerModel | null,
) {
  const sessionId = card.activeSessionId;
  const restart = useRestartSession();
  const session = card.sessions?.find((item) => item.id === sessionId);
  const feature =
    live && session?.tmuxSession
      ? restartFeature(
          session.launchVersion,
          session.runtime ?? card.sessionRuntime,
        )
      : null;
  const agentLabel =
    model?.providers.find(
      (provider) => provider.id === model?.selection.providerId,
    )?.label ?? "agent";
  const failure =
    restart.variables === card.id && restart.data?.ok === false
      ? restart.data.error
      : null;

  return feature
    ? {
        feature,
        agentLabel,
        pending: restart.isPending,
        error: failure,
        onRestart: () => restart.mutate(card.id),
      }
    : null;
}
