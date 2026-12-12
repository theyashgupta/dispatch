export type {
  ChatDetail,
  ChatSettings,
  ChatSummary,
} from "../../../../shared/chats.js";

export interface ChatInputResponse {
  result: "confirmed" | "unconfirmed" | "queued";
}

export interface ChatInterruptResponse {
  interrupted: boolean;
}
