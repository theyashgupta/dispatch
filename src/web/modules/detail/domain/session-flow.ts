import {
  SESSION_STATES,
  type SessionTone,
} from "../../../../shared/session-states.js";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import { isParked, RESUMING_TEXT } from "../../../../shared/session-park.js";
import { chatStatus } from "../../../../shared/chat-view.js";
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

/** Lost terminals have their own recovery controls instead of an enabled composer. */
export function parkedSessionNotice(
  card: Pick<
    Card,
    | "state"
    | "activeSessionId"
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "statusReason"
  >,
  pending = false,
): string | undefined {
  if (!isParked(card) || !hasLiveSession(card)) return undefined;
  return pending || card.statusReason === RESUMING_TEXT
    ? RESUMING_TEXT
    : "Parked. A message resumes the session.";
}

/** A lost terminal needs recovery even when its stored state is still released. */
export function showsParkedLamp(
  card: SessionFlowCard & Pick<Card, "state">,
): boolean {
  return isParked(card) && hasLiveSession(card);
}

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

const STAGE_TONE: Record<SessionFlowState, SessionTone> = {
  idle: "muted",
  working: "neutral",
  waiting: "attention",
  done: "success",
  lost: "error",
  stopped: "muted",
  failed: "error",
};

/**
 * The lamp of the session row: the flow stage and state, or for a chat card the chat status.
 *
 * @remarks A chat card reads its lamp from the same source as the chat footer, because the column
 * lags the stream state, so a stopped turn would still read working.
 */
export function sessionFlowLamp(
  card: SessionFlowCard &
    Pick<Card, "state" | "paused" | "sessionRuntime" | "sessions">,
): { prefix: string; label: string; tone: SessionTone; pulse: boolean } {
  if (showsParkedLamp(card))
    return { prefix: "terminal", ...SESSION_STATES.released, pulse: false };
  if (isStreamCard(card) && !card.startError && !card.provisioningStep) {
    const status = chatStatus(card) ?? SESSION_STATES.idle;
    return {
      prefix: card.tmuxSession == null ? "chat" : "terminal",
      ...status,
      pulse: hasLiveSession(card) && card.state === "working",
    };
  }
  const { stage, state } = sessionFlowStage(card);
  return {
    prefix: stage,
    label: state,
    tone: STAGE_TONE[state],
    pulse: state === "working",
  };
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
