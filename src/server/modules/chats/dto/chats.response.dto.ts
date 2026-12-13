export type {
  ChatDetail,
  ChatScratch,
  ChatSettings,
  ChatSummary,
} from "../../../../shared/chats.js";

export interface ChatInputResponse {
  result: "confirmed" | "unconfirmed" | "queued";
}

export interface ChatInterruptResponse {
  interrupted: boolean;
}

export interface ChatAccountResponse {
  outcome: "moved" | "queued" | "same";
}
