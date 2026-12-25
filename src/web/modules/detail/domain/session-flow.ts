import { agentSessionId } from "../../../../shared/active-session.js";
import {
  SESSION_STATES,
  type SessionTone,
} from "../../../../shared/session-states.js";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import {
  terminalTabDisabledReason,
  moveToChatAvailable,
} from "../../../../shared/stream-chat.js";
import {
  isParked,
  parkedWithoutConversation,
} from "../../../../shared/session-park.js";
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

export { parkedSessionNotice } from "../../../../shared/session-park.js";

export function showMoveToChat(
  card: Pick<
    Card,
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "paused"
    | "state"
    | "activeSessionId"
    | "claudeSessionId"
  >,
  questionOpen: boolean,
): boolean {
  return (
    !parkedWithoutConversation(card) && moveToChatAvailable(card, questionOpen)
  );
}

export function noConversationBody(
  card: Pick<
    Card,
    "column" | "groupId" | "activeSessionId" | "sessionSummaries"
  >,
  canStart: boolean,
): string {
  const message = "This session can't be resumed.";
  if (card.groupId != null)
    return `${message} Unwind ${card.groupId} to To Do, then start another session.`;
  if (card.column === "done")
    return `${message} Move the card to To Do to start another session.`;
  if (!canStart) return message;
  const ordinal = card.sessionSummaries?.find(
    (session) => session.id === card.activeSessionId,
  )?.ordinal;
  const option =
    ordinal == null ? "the Build on option" : `Build on Session ${ordinal}`;
  return `${message} Start another session and select ${option} to keep its commits. Uncommitted changes stay in this session's folder.`;
}

export function canRunInTerminal(
  card: Pick<
    Card,
    | "groupId"
    | "state"
    | "sessionRuntime"
    | "terminalError"
    | "ttydPort"
    | "activeSessionId"
  >,
): boolean {
  if (card.groupId != null) return false;
  return !isParked(card) && !isStreamCard(card) && terminalReady(card);
}

/** A lost terminal needs recovery even when its stored state is still released. */
export function showsParkedLamp(
  card: SessionFlowCard & Pick<Card, "state">,
): boolean {
  return isParked(card) && hasLiveSession(card);
}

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
 * @remarks Start errors, provisioning, a stopped Done session and a lost session are read before the column, so a lost session never reads as working whatever column it was left in.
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
 * The lamp of the session row.
 *
 * @remarks A chat card reads its lamp from the same source as the chat footer, because the column lags the stream state, so a stopped turn would still read working.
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

export function showTerminalReconnect(
  card: Pick<
    Card,
    | "state"
    | "activeSessionId"
    | "sessionRuntime"
    | "claudeSessionId"
    | "groupId"
  >,
): boolean {
  if (card.groupId != null) return false;
  return !parkedWithoutConversation(card);
}

export function terminalReady(
  card: Pick<Card, "terminalError" | "ttydPort" | "activeSessionId">,
): boolean {
  return (
    card.terminalError == null &&
    card.ttydPort != null &&
    card.activeSessionId != null
  );
}

type TerminalCard = Pick<
  Card,
  | "sessionRuntime"
  | "activeSessionId"
  | "sessionSummaries"
  | "sessionLost"
  | "state"
  | "claudeSessionId"
  | "provisioningStep"
  | "tmuxSession"
  | "ttydPort"
  | "terminalError"
>;

function isCodexCard(card: TerminalCard): boolean {
  return (
    isStreamCard(card) &&
    card.sessionSummaries?.find((s) => s.id === card.activeSessionId)
      ?.agentLabel === "Codex"
  );
}

export function detailTerminalDisabledReason(
  card: TerminalCard,
): string | null {
  if (codexTerminal(card)) return null;
  if (isCodexCard(card) && !card.sessionLost)
    return !agentSessionId(card)
      ? "This card has no Codex thread yet."
      : "The Codex session is unavailable.";
  return terminalTabDisabledReason(card);
}

export function codexTerminal(card: TerminalCard): boolean {
  return (
    isCodexCard(card) &&
    !card.sessionLost &&
    card.state !== "stopped" &&
    card.state !== "lost" &&
    !card.provisioningStep &&
    !!agentSessionId(card)
  );
}

export function resetCodexTab(
  card: TerminalCard,
  previous: { id: string | undefined; ready: boolean },
): boolean {
  return (
    isCodexCard(card) &&
    card.ttydPort == null &&
    (card.activeSessionId !== previous.id ||
      (previous.ready && !card.terminalError))
  );
}

export function needsTerminal(
  card: TerminalCard,
  tab: "chat" | "terminal",
): boolean {
  return (
    card.ttydPort == null &&
    !isParked(card) &&
    !card.sessionLost &&
    card.terminalError == null &&
    (!!card.tmuxSession || (tab === "terminal" && codexTerminal(card)))
  );
}
