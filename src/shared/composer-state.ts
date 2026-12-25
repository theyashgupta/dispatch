import type { SessionAttachmentUpload } from "./session-attachments.js";
import { RENEWAL_STUCK_CODE, RENEWAL_STUCK_MESSAGE } from "./account-chain.js";
import { agentSessionId } from "./active-session.js";
import {
  BUILTIN_COMMANDS,
  resolveCommand,
  TERMINAL_ONLY_REASON,
  type CommandItem,
} from "./chat-commands.js";
import { PARK_REFUSALS, parkRefusalText } from "./session-park.js";
import { KEYLESS_STATES, MODE_CHARACTERS } from "./session-input-rules.js";
import {
  DEFAULT_AGENT_LABEL,
  hasLiveSession,
  isStreamCard,
  type StreamStatus,
} from "./stream-session.js";
import type { TerminalQuestion } from "./stream-chat.js";
import type { Card, SupervisorState } from "./types.js";

export type ComposerState =
  | {
      enabled: true;
      canSteer?: boolean;
      agentLabel?: string;
      parkedNotice?: string;
      onStored?: () => void;
      lock?: { text: string; files?: SessionAttachmentUpload[] } | null;
      wait?: () => Promise<boolean> | undefined;
      recovery?: { text: string; hadFiles: boolean; stored: boolean };
      refused?: { current: boolean };
    }
  | { enabled: false; reason: string; permission: boolean };

export const DEFAULT_COMPOSER_LABELS = {
  label: "Message Claude",
  placeholder: "Reply to Claude",
};

export type SendFailure = {
  status: number;
  error: string | null;
  reason: string | null;
  message?: string;
};

export const FINISHED_REASON =
  "This session finished. Start or resume a session to send messages.";
export const PAUSED_REASON =
  "This session is paused. Resume it to send messages.";
export const MODE_TEXT_REASON = "! # & @ input works only in the Terminal tab";
export const SESSION_CHANGED_NOTE =
  "This card changed session. Your text was not sent.";
export const UNCONFIRMED_NOTE =
  "Sent, but Claude has not shown it yet. Check the Terminal tab.";
export const REQUEST_OPEN_REASON = "Answer the request above";
export const TERMINAL_FORK_REASON = "Continuing in terminal";
export const TERMINAL_PERMISSION_REASON = "Answer in the terminal";
export const TERMINAL_QUESTION_REASON = "Answer the question in the terminal";

const GROUP_REASON = "Unwind the group first.";
const FALLBACK_REASON = "Claude can't take input in its current state.";

export const KEYLESS_REASONS: Partial<Record<SupervisorState, string>> = {
  permission_prompt:
    "Claude is waiting for a permission answer in the terminal",
  usage_limit_dialog:
    "A usage limit dialog is open in the terminal. Answer it there.",
  usage_limit_wait: "Claude is waiting for the usage limit to reset.",
  shell_prompt: "Claude exited. Run Claude again to send messages.",
  paused: PAUSED_REASON,
};

/**
 * Whether the chat composer can send.
 *
 * @remarks The order mirrors the server's input route: no live session first, because a finished card can still carry its last supervisor state, then the pause, then the keyless states. A stream card is refused only by an open request, and counts `permission_prompt` or `needs_input` as one until the first status poll, because the card update lands before the poll. `question` is the open question of a terminal card.
 */
export function composerState(
  card: Pick<
    Card,
    | "claudeSessionId"
    | "groupId"
    | "state"
    | "paused"
    | "tmuxSession"
    | "sessionRuntime"
    | "activeSessionId"
    | "sessionLost"
  >,
  stream?: Pick<StreamStatus, "requests">,
  question: TerminalQuestion["mode"] | null = null,
): ComposerState {
  const parked = card.state === "released" && !isStreamCard(card);
  if (card.activeSessionId == null || (!parked && !hasLiveSession(card))) {
    return {
      enabled: false,
      reason: card.groupId != null ? GROUP_REASON : FINISHED_REASON,
      permission: false,
    };
  }
  if (card.paused != null) {
    return { enabled: false, reason: PAUSED_REASON, permission: false };
  }
  if (isStreamCard(card)) {
    if (card.tmuxSession != null) {
      return {
        enabled: false,
        reason: TERMINAL_FORK_REASON,
        permission: false,
      };
    }
    const waiting =
      card.state === "permission_prompt" || card.state === "needs_input";
    if (
      (stream?.requests.length ?? 0) > 0 ||
      (stream === undefined && waiting)
    ) {
      return { enabled: false, reason: REQUEST_OPEN_REASON, permission: false };
    }
    return { enabled: true };
  }
  if (question !== null) {
    return {
      enabled: false,
      reason:
        question !== "terminal"
          ? REQUEST_OPEN_REASON
          : stream?.requests[0]?.kind === "permission"
            ? TERMINAL_PERMISSION_REASON
            : TERMINAL_QUESTION_REASON,
      permission: false,
    };
  }
  if (parked && card.groupId != null) {
    return {
      enabled: false,
      reason: GROUP_REASON,
      permission: false,
    };
  }
  if (parked)
    return agentSessionId(card)
      ? { enabled: true }
      : {
          enabled: false,
          reason: PARK_REFUSALS["no-conversation"],
          permission: false,
        };
  if (card.state !== undefined && KEYLESS_STATES.has(card.state)) {
    return {
      enabled: false,
      reason: KEYLESS_REASONS[card.state] ?? FALLBACK_REASON,
      permission: card.state === "permission_prompt",
    };
  }
  return { enabled: true };
}

export function draftRefusal(
  text: string,
  commands: readonly CommandItem[] = BUILTIN_COMMANDS,
  runtime: "stream" | "tmux" = "tmux",
): string | null {
  const first = text.trimStart().charAt(0);
  if (first === "/") {
    return resolveCommand(text, commands).kind === "unsupported"
      ? TERMINAL_ONLY_REASON
      : null;
  }
  if (first === "@" && runtime === "stream") return null;
  if (!MODE_CHARACTERS.has(first)) return null;
  return runtime === "stream"
    ? "! # & input works only in the Terminal tab"
    : MODE_TEXT_REASON;
}

export function sendFailureCopy(
  failure: SendFailure,
  agent = DEFAULT_AGENT_LABEL,
): string {
  const why = failure.reason == null ? "" : ` (${failure.reason})`;
  switch (failure.error) {
    case RENEWAL_STUCK_CODE:
      return RENEWAL_STUCK_MESSAGE;
    case "resume-refused":
      return (
        parkRefusalText(failure.reason, failure.message) ??
        PARK_REFUSALS["resume-failed"]
      );
    case "steer-refused":
      return "The turn cannot take a message. Your draft is still here.";
    case "session-state-refused":
      return `${agent} can't take input right now${why}.`;
    case "session-changed":
      return SESSION_CHANGED_NOTE;
    case "queue-full":
      return "The queue is full. Remove a message first.";
    case "session-busy":
      if (failure.message?.trim()) return failure.message;
      return "Another message is still being typed. Try again in a moment.";
    case "uploads-refused":
      return `Dispatch couldn't save the attachments${why}. Check the session folder and try again.`;
    case "id-conflict":
      return "Dispatch matched this send to another message. Check the chat before trying again.";
    case "still-storing":
      return "Dispatch is still saving this message. Wait for it to finish.";
    case "no-stream-session":
      return "This review uses a terminal. Open it to send your message.";
    case "stream-running":
      return "The session is already running. Refresh the chat and try again.";
    case "update-installing":
      return (
        failure.message ??
        "Dispatch is installing an update. Send again in a minute."
      );
    case "invalid-delivery":
      return "This delivery option is unavailable. Refresh the chat and try again.";
    case "invalid-id":
      return "Dispatch couldn't identify this message. Refresh the chat and try again.";
    case "invalid-card-id":
    case "unknown-card":
      return "Dispatch couldn't find this card. Reopen it from the board.";
    case "invalid sessionId":
    case "unknown-session":
      return "Dispatch couldn't find this session. Reopen the chat.";
    case "invalid review":
    case "not-found":
      return "Dispatch couldn't find this review. Reopen the pull request.";
    case "terminal-open":
      return "The session is open in a terminal. Close the terminal and send again.";
    case "no-live-session":
      return "This session has no live terminal.";
    case "invalid-text":
      return `This text can't be sent${why}.`;
    case "command-unsupported":
      return TERMINAL_ONLY_REASON;
    case "invalid-attachment":
      return `An attached file can't be sent${why}.`;
    case "cap-reached":
      return (
        failure.message ?? "This run reached its spend cap. Raise the cap."
      );
    case "run-in-progress":
      return "Dispatch is still starting the last message or a new run. Try again in a moment.";
    default:
      if (failure.message?.trim()) return failure.message;
      if (failure.reason?.trim()) return failure.reason;
      return failure.status === 0
        ? "Couldn't reach Dispatch. Try again."
        : "Couldn't send the message. Try again.";
  }
}
