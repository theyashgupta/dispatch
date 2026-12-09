import {
  KEYLESS_STATES,
  MODE_CHARACTERS,
} from "../../../../shared/session-input-rules.js";
import type { Card, SupervisorState } from "../../../../shared/types.js";

export type ComposerState =
  | { enabled: true }
  | { enabled: false; reason: string; permission: boolean };

export type SendFailure = {
  status: number;
  error: string | null;
  reason: string | null;
};

export const FINISHED_REASON =
  "This session finished. Start or resume a session to send messages.";
export const PAUSED_REASON =
  "This session is paused. Resume it to send messages.";
export const MODE_TEXT_REASON =
  "Slash commands and ! # & @ input work only in the Terminal tab";
export const UNCONFIRMED_NOTE =
  "Sent, but Claude has not shown it yet. Check the Terminal tab.";

const FALLBACK_REASON = "Claude can't take input in its current state.";

export const KEYLESS_REASONS: Partial<Record<SupervisorState, string>> = {
  permission_prompt:
    "Claude is waiting for a permission answer in the terminal",
  usage_limit_dialog:
    "A usage limit dialog is open in the terminal. Answer it there.",
  usage_limit_wait: "Claude is waiting for the usage limit to reset.",
  shell_prompt: "Claude exited. Run Claude again to send messages.",
  paused: PAUSED_REASON,
  released: "This session was released and takes no input.",
};

/**
 * Whether the chat composer can send, or the reason it cannot, from the wire card.
 *
 * @remarks
 * The order mirrors the server's input route: no live session first, because a finished card can
 * still carry its last supervisor state, then the pause, then the keyless states.
 */
export function composerState(
  card: Pick<
    Card,
    "state" | "paused" | "tmuxSession" | "activeSessionId" | "sessionLost"
  >,
): ComposerState {
  if (card.activeSessionId == null || !card.tmuxSession || card.sessionLost) {
    return { enabled: false, reason: FINISHED_REASON, permission: false };
  }
  if (card.paused != null) {
    return { enabled: false, reason: PAUSED_REASON, permission: false };
  }
  if (card.state !== undefined && KEYLESS_STATES.has(card.state)) {
    return {
      enabled: false,
      reason: KEYLESS_REASONS[card.state] ?? FALLBACK_REASON,
      permission: card.state === "permission_prompt",
    };
  }
  return { enabled: true };
}

/** The client-side refusal for a draft, or null when the draft can be sent as typed. */
export function draftRefusal(text: string): string | null {
  const first = text.trimStart().charAt(0);
  return MODE_CHARACTERS.has(first) ? MODE_TEXT_REASON : null;
}

/** The copy shown under the composer for a refused or failed send. */
export function sendFailureCopy(failure: SendFailure): string {
  const why = failure.reason == null ? "" : ` (${failure.reason})`;
  switch (failure.error) {
    case "session-state-refused":
      return `Claude can't take input right now${why}.`;
    case "session-busy":
      return "Another message is still being typed. Try again in a moment.";
    case "no-live-session":
      return "This session has no live terminal.";
    case "invalid-text":
      return `This text can't be sent${why}.`;
    default:
      return failure.status === 0
        ? "Couldn't reach Dispatch. Try again."
        : "Couldn't send the message. Try again.";
  }
}
