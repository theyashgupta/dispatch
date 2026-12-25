import { agentSessionId } from "./active-session.js";
import type { Card } from "./types.js";

export const RESUMING_TEXT = "Resuming the session";

type LaunchReason = "agent-present" | "launch-pending" | "program-running";
/** Parked sessions and Run share the same guidance even when the agent label changes. */
export function launchText(reason: LaunchReason, label: string) {
  if (reason === "agent-present")
    return `${label} is still in this terminal. Continue there, or exit it and press Run ${label} again. If it is suspended at a shell prompt, type fg.`;
  if (reason === "launch-pending")
    return `${label} is still starting in this terminal. Wait, then look at the terminal.`;
  return `A program runs in this terminal. Exit it, then press Run ${label}.`;
}

export const PARK_REFUSALS = {
  "agent-present": launchText("agent-present", "Claude"),
  "launch-pending": launchText("launch-pending", "Claude"),
  "program-running": launchText("program-running", "Claude"),
  "split-terminal":
    "This terminal has multiple panes. Close the extra panes before parking.",
  "memory-pressure":
    "There is not enough memory to resume the session. Try again later.",
  "in-progress":
    "The card is still In progress. Wait until it moves out of In progress.",
  "not-parked": "This session is not parked.",
  resuming: "Wait for the session to finish resuming.",
  "resume-failed":
    "The saved conversation could not be resumed. The session is still parked.",
  "resume-not-ready":
    "The session did not become ready. Check the terminal before trying again.",
  "turn-running": "Wait for the current turn to finish.",
  "tool-running": "Wait for the running tool to finish.",
  "background-task": "Wait for background work to finish.",
  "account-move":
    "An account move is waiting. Respond in the Terminal tab before parking.",
  "question-open": "Answer the open question before parking.",
  "permission-open": "Respond to the permission request before parking.",
  draft: "Send or clear the draft before parking.",
  "not-terminal": "Only terminal sessions can be parked.",
  legacy: "This terminal has no shell to keep open after exit.",
  "no-live-session": "This card has no live session to park.",
  "no-conversation": "There is no saved conversation to return to.",
  paused: "Unpause the card before parking.",
  starting: "Wait for the session to finish starting.",
  "already-parked": "This session is already parked.",
  busy: "The session is busy. Try again when it is idle.",
  "exit-failed":
    "Could not confirm that the session and its processes exited. Check the terminal.",
} as const;

export type ParkRefusal = keyof typeof PARK_REFUSALS;

/** New server codes can still explain a refusal to an older client. */
export function parkRefusalText(
  reason?: string | null,
  text?: string,
): string | undefined {
  if (text?.trim()) return text;
  return reason && Object.hasOwn(PARK_REFUSALS, reason)
    ? PARK_REFUSALS[reason as ParkRefusal]
    : undefined;
}

/** A parked session keeps its column and can lose its terminal at boot. */
export function isParked(card: Pick<Card, "state">): boolean {
  return card.state === "released";
}

/** Only a saved id can resume the parked conversation after terminal loss. */
export function parkedSessionNotice(
  card: Pick<
    Card,
    | "state"
    | "activeSessionId"
    | "claudeSessionId"
    | "statusReason"
    | "sessionLost"
    | "tmuxSession"
    | "sessionRuntime"
  >,
  pending = false,
): string | undefined {
  if (
    !isParked(card) ||
    !card.activeSessionId ||
    !agentSessionId(card) ||
    card.sessionRuntime === "stream"
  )
    return undefined;
  return pending || card.statusReason === RESUMING_TEXT
    ? RESUMING_TEXT
    : "Parked. A message resumes the session.";
}

/** Stored cards keep supervisor state on the selected session. */
export function activeSessionParked(
  card: Pick<Card, "sessions" | "activeSessionId">,
): boolean {
  return (
    card.sessions?.some(
      (session) => session.id === card.activeSessionId && isParked(session),
    ) === true
  );
}

type ParkedCard = Pick<
  Card,
  "state" | "activeSessionId" | "sessionRuntime" | "claudeSessionId"
>;

function hasParkedTerminal(card: ParkedCard): boolean {
  return (
    isParked(card) &&
    Boolean(card.activeSessionId) &&
    card.sessionRuntime !== "stream"
  );
}

export function parkedWithoutConversation(card: ParkedCard): boolean {
  return hasParkedTerminal(card) && !agentSessionId(card);
}

export function requiresNewSession(
  card: ParkedCard & Pick<Card, "sessionLost">,
): boolean {
  return (
    hasParkedTerminal(card) &&
    (!agentSessionId(card) || card.sessionLost !== true)
  );
}

export function retryStartAction(
  card: Parameters<typeof requiresNewSession>[0],
): "dialog" | "repeat" {
  return requiresNewSession(card) ? "dialog" : "repeat";
}

export function canStartAnotherSession(
  card: Pick<Card, "column" | "groupId" | "workspacePath" | "paused">,
): boolean {
  return (
    card.column !== "done" &&
    card.column !== "inbox" &&
    card.groupId == null &&
    Boolean(card.workspacePath) &&
    card.paused == null
  );
}
