import {
  hasLiveSession,
  isStreamCard,
  STREAM_DENY_MESSAGE_MAX,
  TURN_LOST_NOTICE,
  type StreamAnswer,
  type StreamRequest,
  type StreamStatus,
} from "./stream-session.js";
import type { QuestionItem } from "./transcript-events.js";
import type { Card } from "./types.js";

type StreamCard = Pick<
  Card,
  "tmuxSession" | "sessionRuntime" | "sessionLost" | "stateReason" | "paused"
>;

export type TerminalAction = "continue" | "back";

export interface SessionChatStream {
  requests: StreamRequest[];
  answering: string | null;
  answerError: { requestId: string; text: string } | null;
  onAnswer: (requestId: string, answer: StreamAnswer) => void;
  notice: string | null;
  noticeLabel?: string;
  stop: { pending: boolean; onStop: () => void } | null;
  hint: string | null;
  terminalAction: TerminalAction | null;
  terminalPending: boolean;
  terminalError: string | null;
  onTerminalAction: () => void;
}

export const TERMINAL_FINISHED_REASON =
  "Terminal closed: the session finished.";
export const TERMINAL_STREAM_REASON =
  "Chat session: use Continue in terminal to open one.";

/**
 * Whether the stream status should poll: a live stream card whose chat is on a visible page.
 *
 * @remarks A tmux card never polls, so it makes no new requests.
 */
export function streamPollEnabled(
  card: Pick<Card, "tmuxSession" | "sessionRuntime" | "sessionLost">,
  shown: boolean,
  visible: boolean,
): boolean {
  return shown && visible && isStreamCard(card) && hasLiveSession(card);
}

/** The notice above the composer: the status notice, else the lost-turn copy, else null. */
export function streamNotice(
  card: Pick<Card, "stateReason">,
  status: Pick<StreamStatus, "notice"> | undefined,
): string | null {
  if (status?.notice != null && status.notice !== "") return status.notice;
  return card.stateReason === "turn_lost" ? TURN_LOST_NOTICE : null;
}

/** The queued count hint under the composer, or null when nothing waits. */
export function queuedHint(queued: number): string | null {
  if (queued <= 0) return null;
  return queued === 1
    ? "1 message queued for the next turn"
    : `${queued} messages queued for the next turn`;
}

/**
 * The terminal action a stream card offers, or null.
 *
 * @remarks Continue shows only once the status reads idle with no open request, because the server
 * refuses the terminal while a turn runs or a request waits.
 */
export function terminalAction(
  card: StreamCard,
  status: Pick<StreamStatus, "turn" | "requests"> | undefined,
): TerminalAction | null {
  if (!isStreamCard(card) || !hasLiveSession(card) || card.paused != null) {
    return null;
  }
  if (card.tmuxSession != null) return "back";
  return status?.turn === "idle" && status.requests.length === 0
    ? "continue"
    : null;
}

/** Why the Terminal tab is disabled, or null when it has a terminal to show. */
export function terminalTabDisabledReason(
  card: Pick<Card, "tmuxSession" | "sessionRuntime" | "sessionLost">,
): string | null {
  if (card.tmuxSession != null && card.sessionLost !== true) return null;
  return isStreamCard(card) && hasLiveSession(card)
    ? TERMINAL_STREAM_REASON
    : TERMINAL_FINISHED_REASON;
}

/** A decline of any request, with the trimmed message when one is given. */
export function denyAnswer(message: string): StreamAnswer {
  const text = message.trim().slice(0, STREAM_DENY_MESSAGE_MAX);
  return text === "" ? { choice: "deny" } : { choice: "deny", message: text };
}

/**
 * The answer to a question request, keyed by question text, or null while a question has no pick.
 *
 * @remarks Several picks of a multi-select question join with ", ", the form Claude's own picker sends.
 * A typed answer replaces the pick of a single-select question and joins the picks of a multi-select one.
 */
export function questionAnswer(
  questions: readonly QuestionItem[],
  picks: Readonly<Record<string, readonly string[]>>,
  others: Readonly<Record<string, string>> = {},
): StreamAnswer | null {
  const answers: Record<string, string> = {};
  for (const q of questions) {
    const chosen = (picks[q.question] ?? []).filter((p) =>
      q.options.includes(p),
    );
    const other = others[q.question]?.trim() ?? "";
    const parts = q.multiSelect
      ? [...q.options.filter((o) => chosen.includes(o)), other]
      : [other === "" ? (chosen[0] ?? "") : other];
    const text = parts.filter((p) => p !== "").join(", ");
    if (text === "") return null;
    answers[q.question] = text;
  }
  return { choice: "answer", answers };
}

/** The copy under a request card or the terminal action when the server refuses it. */
export function streamActionFailureCopy(failure: {
  status: number;
  error: string | null;
}): string {
  if (failure.status === 0) return "Couldn't reach Dispatch. Try again.";
  if (failure.status === 404) return "This request is no longer open.";
  if (failure.status === 409) {
    return "Claude is busy. Wait for the turn to end and try again.";
  }
  return "That didn't work. Try again.";
}

/** Whether the chat offers Switch to chat view: a live terminal session that is not a stream session and not paused. */
export function moveToChatAvailable(
  card: StreamCard & Pick<Card, "sessions" | "activeSessionId">,
): boolean {
  return (
    !isStreamCard(card) &&
    hasLiveSession(card) &&
    card.tmuxSession != null &&
    card.paused == null
  );
}

const MOVE_REFUSALS: Record<string, string> = {
  "move-turn-running": "Claude is working. Move when this turn ends.",
  "move-turn-unconfirmed":
    "Dispatch has not seen Claude finish a turn since it started, so it cannot tell that Claude is idle. Choose Move when this turn ends, then give Claude a message in the terminal.",
  "move-turn-unknown":
    "Dispatch couldn't read the terminal, or it shows a dialog or usage limit. Check the terminal and try again.",
  "move-no-conversation":
    "Dispatch doesn't know this conversation yet. Try again in a moment.",
  "move-hooks-off": "Chat needs hooks. Turn them on in Settings.",
  "move-loop-card": "Loop and group cards stay in the terminal.",
  "move-review-session": "Pull request review sessions stay in the terminal.",
  "move-not-terminal": "This card has no live terminal session.",
  "move-card-busy":
    "A start, move or pause is in progress. Try again when it ends.",
};

/**
 * The copy under Switch to chat view when the server refuses the move.
 *
 * @remarks It does not reuse `streamActionFailureCopy`, which reads every 409 as a busy turn.
 */
export function moveRefusalCopy(failure: {
  status: number;
  error: string | null;
}): string {
  if (failure.status === 0) return "Couldn't reach Dispatch. Try again.";
  if (failure.error !== null && Object.hasOwn(MOVE_REFUSALS, failure.error)) {
    return MOVE_REFUSALS[failure.error];
  }
  return "That didn't work. Try again.";
}
