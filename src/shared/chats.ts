import type { SessionAttachmentUpload } from "./session-attachments.js";
import type { SessionModelChoice } from "./session-model.js";
import type { SupervisorState } from "./types.js";

export type ChatPermissionMode = "ask" | "skip";

export const CHAT_PERMISSION_MODES: readonly ChatPermissionMode[] = [
  "ask",
  "skip",
];

export const CHAT_TITLE_MAX = 80;

export const CHAT_IDLE_STOP_MINUTES_DEFAULT = 10;

export const CHAT_PROCESS_CAP_DEFAULT = 2;

export const CHAT_IDLE_STOP_MINUTES_RANGE = { min: 1, max: 240 } as const;

export const CHAT_PROCESS_CAP_RANGE = { min: 1, max: 6 } as const;

export interface ChatSettings {
  idleStopMinutes: number;
  processCap: number;
}

/** The refusal of a send when every chat process of the cap runs a turn. */
export function chatCapRefusal(cap: number): string {
  return cap === 1
    ? "1 chat is working. Wait for it to finish, or stop it."
    : `${cap} chats are working. Wait for one to finish, or stop one.`;
}

export const CHAT_RESUME_LOST_NOTICE =
  "The old conversation could not resume. This is a new conversation in the same folder.";

export interface ChatSummary {
  id: string;
  title: string;
  folder: string;
  scratch: boolean;
  state: SupervisorState;
  lastMessageAt: string;
  pinnedAt?: string;
}

export interface UpdateChatRequest {
  title?: string;
  pinned?: boolean;
}

export interface ChatDetail extends ChatSummary {
  permissionMode: ChatPermissionMode;
  modelChoice?: SessionModelChoice;
  claudeAccountId?: string;
  pendingClaudeAccountId?: string;
  accountPinned?: boolean;
  turnLost: boolean;
  firstSendFailed?: boolean;
  cost: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatScratch {
  files: number | null;
}

export interface CreateChatRequest {
  folder?: string;
  trustFolder?: boolean;
  permissionMode: ChatPermissionMode;
  modelChoice?: SessionModelChoice;
  accountId?: string;
  text: string;
  attachments?: SessionAttachmentUpload[];
}

export const CHAT_FOLDER_UNTRUSTED = "folder-untrusted";

export const CHAT_FOLDER_UNTRUSTED_REASON =
  "Claude does not trust this folder yet. Confirm that you trust it, then send again.";
