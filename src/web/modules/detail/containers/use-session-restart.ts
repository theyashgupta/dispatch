import { agentSessionId } from "../../../../shared/active-session.js";
import {
  restartFeature,
  sessionAgentLabel,
} from "../../../../shared/server-version.js";
import { useRestartSession } from "@/modules/detail/queries/detail-queries";
import type { Card } from "../../../../shared/types.js";

export function useSessionRestart(card: Card, live: boolean) {
  const sessionId = card.activeSessionId;
  const restart = useRestartSession();
  const session = card.sessions?.find((item) => item.id === sessionId);
  const feature =
    live && session?.tmuxSession && agentSessionId(session)
      ? restartFeature(
          session.launchVersion,
          session.runtime ?? card.sessionRuntime,
        )
      : null;
  const agentLabel = sessionAgentLabel(session?.agentLabel);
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
