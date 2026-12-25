import { sessionAgentLabel } from "../../../../shared/server-version.js";
import { isParked } from "../../../../shared/session-park.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import {
  hasRunningSession,
  isLoopCard,
} from "../../../../shared/running-group.js";
import type { ActionRefusal } from "../../../../shared/memory-refusal.js";
import { FROZEN_RELAUNCH_MINUTES } from "../../../../shared/orchestrator-limits.js";
import type { Card } from "../../../../shared/types.js";

export function cardAgentLabel(card: Card): string {
  const session =
    card.sessions?.find((s) => s.id === card.activeSessionId) ??
    card.sessionSummaries?.find((s) => s.active);
  return sessionAgentLabel(session?.agentLabel, DEFAULT_AGENT_LABEL);
}

export function pauseTitle(
  card: Card,
  agentLabel = cardAgentLabel(card),
): string {
  return `Stop ${agentLabel} and its commands until you resume the loop`;
}

const NETWORK_COPY = "Couldn't reach the server. Try again.";

export function pauseFailureCopy(result: ActionRefusal): string {
  switch (result.error) {
    case "already-paused":
      return "This loop is already paused.";
    case "not-paused":
      return "This loop is not paused.";
    case "not-pausable":
      return `Can't pause: ${result.reason}.`;
    case "busy":
      return "Another action is running on this card. Try again.";
    case "unpause-incomplete":
      return `Can't resume: ${result.reason}.`;
  }
  return result.status === 404 ? "This card no longer exists." : NETWORK_COPY;
}

export function pausedNote(card: Card): string | null {
  if (!card.paused) return null;
  return card.paused.by === "memory"
    ? "Paused for memory. Dispatch resumes it when swap falls."
    : "Paused. Resume it when you are ready.";
}

export function frozenNote(
  card: Card,
  agentLabel = cardAgentLabel(card),
): string | null {
  if (card.state !== "frozen" || card.stateSince === undefined) return null;
  const since = new Date(card.stateSince);
  if (Number.isNaN(since.getTime())) return null;
  const time = since.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  return `Frozen after an idle compaction since ${time}. Dispatch relaunches ${agentLabel} with resume ${FROZEN_RELAUNCH_MINUTES} minutes after that.`;
}

export function pauseAction(card: Card): "pause" | "resume" | null {
  if (card.paused) return "resume";
  if (isParked(card)) return null;
  return isLoopCard(card) && hasRunningSession(card) ? "pause" : null;
}

export function startAnotherBlockedTitle(card: Card): string | null {
  return card.paused ? "Resume the loop first" : null;
}

export function sessionStarting(card: Card): boolean {
  return card.provisioningStep != null;
}

export function runClaudeBlockedTitle(
  card: Card,
  agentLabel = cardAgentLabel(card),
): string | null {
  if (sessionStarting(card)) return "A session is starting";
  return (
    startAnotherBlockedTitle(card) ??
    (card.state === "working"
      ? `${agentLabel} is working in this session`
      : null)
  );
}

export function sessionSwitcherState(
  card: Card,
): { blockedTitle: string | null } | null {
  if ((card.sessionSummaries?.length ?? 0) < 2) return null;
  return { blockedTitle: card.paused ? "Press Resume loop first." : null };
}
