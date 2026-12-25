import type { SessionAttachment } from "../../../../shared/session-attachments.js";
import {
  SWITCH_HISTORY_FAILURE,
  SWITCH_QUEUE_FAILURE,
  switchStopFailure,
  type ChatDetail,
  HANDOFF_COMMAND_REASON,
  CHAT_FOLDER_UNTRUSTED_REASON,
} from "../../../../shared/chats.js";
import {
  providerUnavailable,
  providerSendRefusal,
} from "../../../../shared/model-picker.js";
import { sendFailureCopy } from "../../../../shared/composer-state.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import type { Card, SupervisorState } from "../../../../shared/types.js";

export type ChatMark = "working" | "needs-you";

export const CHAT_EMPTY = {
  title: "No messages yet",
  description: "Send a message to start the chat.",
};

export function chatSessionId(id: string): string {
  return `chat:${id}`;
}

export function chatMark(state: SupervisorState): ChatMark | null {
  if (state === "working") return "working";
  if (state === "permission_prompt" || state === "needs_input") {
    return "needs-you";
  }
  return null;
}

/**
 * The card shape the shared chat helpers read for one chat.
 *
 * @remarks The server starts or resumes its process on the next send, so the composer stays open after an idle stop.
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

/** The pending send of the first message of a new chat. See docs/adr/chat-first-send.md. */
export function firstSendPending(
  firstText: string | null,
  events: readonly ChatEvent[],
  hasOlder: boolean,
  ended: boolean,
  attachments?: SessionAttachment[],
): { text: string; after: number; attachments?: SessionAttachment[] } | null {
  if (
    firstText === null ||
    (firstText.trim() === "" && !attachments?.length) ||
    hasOlder ||
    ended
  ) {
    return null;
  }
  return events.some((e) => e.type === "user")
    ? null
    : {
        text: firstText,
        after: 0,
        ...(attachments?.length && { attachments }),
      };
}

/**
 * The text of a refused chat send.
 *
 * @remarks The server message comes first, because the cap and memory refusals carry their own text.
 */
export function chatSendFailureCopy(
  failure: {
    status: number;
    error: string | null;
    reason: string | null;
    message?: string;
  },
  agentLabel = "Agent",
  currentProvider?: string,
): string {
  if (failure.message !== undefined && failure.message !== "") {
    return failure.message;
  }
  if (currentProvider) {
    switch (failure.error) {
      case "provider-not-ready":
        return providerSendRefusal(agentLabel, failure.reason);
      case "handoff-secret":
        return `Switch stopped: the chat may contain a secret. Stay on ${currentProvider}.`;
      case "handoff-command":
        return HANDOFF_COMMAND_REASON;
      case "folder-untrusted":
        return CHAT_FOLDER_UNTRUSTED_REASON;
      case "queue-read-failed":
        return SWITCH_QUEUE_FAILURE;
      case "provider-stop-failed":
        return switchStopFailure(currentProvider);
      case "handoff-failed":
        return SWITCH_HISTORY_FAILURE;
      case "chat-busy":
        return "The chat is busy. Wait for it to finish and try again.";
      case "memory-pressure":
        return "Memory is low. Stop a session or close an app, then send again.";
      case "chat-cap-reached":
        return "Too many chats are running. Wait for one to finish or stop one.";
    }
  }
  if (failure.error === "provider-not-ready")
    return providerUnavailable(agentLabel, failure.reason);
  if (failure.error === "session-state-refused")
    return failure.reason || `${agentLabel} cannot take input right now.`;
  if (failure.error === "invalid-model")
    return "This model is unavailable. Choose another model and send again.";
  if (failure.error === "invalid-effort")
    return "This effort is unavailable. Choose another effort and send again.";
  const copy = sendFailureCopy(failure);
  const unknown =
    copy ===
    sendFailureCopy({ status: failure.status, error: null, reason: null });
  if (
    currentProvider &&
    failure.status !== 0 &&
    (failure.status === 409 || unknown)
  )
    return `Could not switch providers. Try again or stay on ${currentProvider}.`;
  return unknown && failure.reason !== null ? failure.reason : copy;
}

/**
 * Keep a saved handoff visible even if the catalog goes offline.
 * @remarks Adapted from T3 Code usePendingHandoffRow and modelFallbackBannerItem. Only an available alternative can resolve a limit.
 */
export function handoffNotice(
  pending: boolean,
  limited: boolean,
  ready: boolean,
) {
  return pending ? "pending" : limited && ready ? "limit" : null;
}
