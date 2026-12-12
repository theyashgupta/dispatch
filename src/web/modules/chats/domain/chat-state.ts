import type { ChatDetail, ChatSummary } from "../../../../shared/chats.js";
import { sendFailureCopy } from "../../../../shared/composer-state.js";
import type { StreamStatus } from "../../../../shared/stream-session.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import type { Card, SupervisorState } from "../../../../shared/types.js";

export type ChatMark = "working" | "needs-you";

export const RECENT_CHATS_MAX = 20;

export const CHAT_EMPTY = {
  title: "No messages yet",
  description: "Send a message to start the chat.",
};

/** The stream session id of a chat. */
export function chatSessionId(id: string): string {
  return `chat:${id}`;
}

/** The sidebar mark of a chat state: working, needs you, or none. */
export function chatMark(state: SupervisorState): ChatMark | null {
  if (state === "working") return "working";
  if (state === "permission_prompt" || state === "needs_input") {
    return "needs-you";
  }
  return null;
}

/** The chats the sidebar lists, newest message first. */
export function recentChats(chats: readonly ChatSummary[]): ChatSummary[] {
  return [...chats]
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .slice(0, RECENT_CHATS_MAX);
}

/**
 * The card shape the shared chat helpers read for one chat.
 *
 * @remarks A chat is never lost: the server starts or resumes its process on the next send, so the
 * composer stays open after an idle stop.
 */
export function chatCard(
  chat: Pick<ChatDetail, "id" | "state" | "turnLost">,
  turn: "idle" | "running" | undefined,
): Pick<
  Card,
  | "id"
  | "state"
  | "tmuxSession"
  | "sessionRuntime"
  | "activeSessionId"
  | "sessionLost"
  | "stateReason"
  | "paused"
> {
  return {
    id: chat.id,
    activeSessionId: chatSessionId(chat.id),
    sessionRuntime: "stream",
    sessionLost: false,
    state:
      turn === "running"
        ? "working"
        : turn === "idle" && chat.state === "working"
          ? "idle"
          : chat.state,
    ...(chat.turnLost ? { stateReason: "turn_lost" as const } : {}),
  };
}

/**
 * The pending send of the first message of a new chat, or null once the transcript can hold it.
 *
 * @remarks Any user event in a new chat is the first message, so the row hides on the first one even
 * when its text differs, for example with attachments. With older pages the first message is out of
 * view, so the row must not come back at the bottom. A process that ended with a notice never
 * answers, so the row goes and the notice tells why.
 */
export function firstSendPending(
  firstText: string | null,
  events: readonly ChatEvent[],
  hasOlder: boolean,
  ended: boolean,
): { text: string; after: number } | null {
  if (firstText === null || firstText.trim() === "" || hasOlder || ended) {
    return null;
  }
  return events.some((e) => e.type === "user")
    ? null
    : { text: firstText, after: 0 };
}

/**
 * The label of the stream notice of a chat, or undefined for the shared default.
 *
 * @remarks A first send that did not start was never sent, so "Interrupted" would be wrong for it.
 */
export function chatNoticeLabel(
  status: Pick<StreamStatus, "firstSendFailed"> | undefined,
): string | undefined {
  return status?.firstSendFailed === true ? "Not sent" : undefined;
}

/**
 * The text of a refused chat send.
 *
 * @remarks The server message comes first, because the cap and memory refusals carry their own
 * text. A reason with an unknown error code is shown as it is.
 */
export function chatSendFailureCopy(failure: {
  status: number;
  error: string | null;
  reason: string | null;
  message?: string;
}): string {
  if (failure.message !== undefined && failure.message !== "") {
    return failure.message;
  }
  const copy = sendFailureCopy(failure);
  const unknown =
    copy ===
    sendFailureCopy({ status: failure.status, error: null, reason: null });
  return unknown && failure.reason !== null ? failure.reason : copy;
}
