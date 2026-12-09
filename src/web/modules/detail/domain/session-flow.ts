import { hasLiveSession } from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import { doneSessionKind } from "./done-session.js";

export type SessionFlowStageId = "item" | "agent" | "terminal" | "result";
export type SessionFlowState =
  | "idle"
  | "working"
  | "waiting"
  | "done"
  | "lost"
  | "stopped"
  | "failed";

type SessionFlowCard = Pick<
  Card,
  | "column"
  | "tmuxSession"
  | "sessionRuntime"
  | "sessionLost"
  | "activeSessionId"
  | "sessionSummaries"
  | "provisioningStep"
  | "startError"
>;

/** Whether the card's active session is no longer live, the one lost test for the panel and the flow row. */
export function isActiveSessionLost(
  card: Pick<
    Card,
    "activeSessionId" | "tmuxSession" | "sessionRuntime" | "sessionLost"
  >,
): boolean {
  return card.activeSessionId != null && !hasLiveSession(card);
}

/**
 * Where a card's session sits on the item, agent, terminal, result row, and in what state.
 *
 * @remarks Start errors, provisioning, a stopped Done session and a lost session are read before the column, so a lost
 * session never reads as working whatever column it was left in.
 */
export function sessionFlowStage(card: SessionFlowCard): {
  stage: SessionFlowStageId;
  state: SessionFlowState;
} {
  if (card.startError) return { stage: "agent", state: "failed" };
  if (card.provisioningStep) return { stage: "agent", state: "working" };
  if (doneSessionKind(card) === "stopped") {
    return { stage: "terminal", state: "stopped" };
  }
  if (isActiveSessionLost(card)) return { stage: "terminal", state: "lost" };
  switch (card.column) {
    case "in_progress":
      return hasLiveSession(card)
        ? { stage: "terminal", state: "working" }
        : { stage: "item", state: "idle" };
    case "needs_input":
      return { stage: "terminal", state: "waiting" };
    case "agent_done":
    case "in_review":
    case "done":
      return { stage: "result", state: "done" };
    case "parked":
      return { stage: "terminal", state: "idle" };
    default:
      return { stage: "item", state: "idle" };
  }
}

/** Whether the panel shows the session row: the card has a session or a start attempt. */
export function hasSessionFlow(
  card: Pick<
    Card,
    | "activeSessionId"
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "provisioningStep"
    | "startError"
  >,
): boolean {
  return Boolean(
    card.activeSessionId ||
    hasLiveSession(card) ||
    card.provisioningStep ||
    card.startError,
  );
}

/** Whether the card's active session has a live terminal to show. */
export function terminalReady(
  card: Pick<Card, "terminalError" | "ttydPort" | "activeSessionId">,
): boolean {
  return (
    card.terminalError == null &&
    card.ttydPort != null &&
    card.activeSessionId != null
  );
}
