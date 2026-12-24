import type { InterruptResult } from "../../../../shared/stream-session.js";

export type {
  ChatRepository,
  ChatWorktreeStatus,
  DeleteChatResponse,
  ChatCardLink,
  ChatDetail,
  ChatScratch,
  ChatSettings,
  ChatSummary,
  MakeTicketResponse,
  TicketDraft,
} from "../../../../shared/chats.js";

export interface ChatInputResponse {
  result:
    | "confirmed"
    | "unconfirmed"
    | "queued"
    | "waiting"
    | "sending"
    | "held"
    | "delivered"
    | "removed"
    | "failed";
}

export type ChatInterruptResponse = InterruptResult;

export interface ChatAccountResponse {
  outcome: "moved" | "queued" | "same";
}
