export type {
  ChatCardLink,
  ChatDetail,
  ChatScratch,
  ChatSettings,
  ChatSummary,
  MakeTicketResponse,
  TicketDraft,
} from "../../../../shared/chats.js";

export interface ChatInputResponse {
  result: "confirmed" | "unconfirmed" | "queued";
}

export interface ChatInterruptResponse {
  interrupted: boolean;
}
