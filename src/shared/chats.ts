import type { SessionAttachmentUpload } from "./session-attachments.js";
import type { SessionModelChoice } from "./session-model.js";
import type { BoardKey, SupervisorState } from "./types.js";

export type ChatPermissionMode = "ask" | "acceptEdits" | "auto" | "skip";

export const CHAT_PERMISSION_MODES: readonly ChatPermissionMode[] = [
  "ask",
  "acceptEdits",
  "auto",
  "skip",
];

export const PERMISSION_LABELS: Record<ChatPermissionMode, string> = {
  ask: "Supervised",
  acceptEdits: "Auto-accept edits",
  auto: "Auto",
  skip: "Full access",
};

export function chatPermissionMode(value: unknown): ChatPermissionMode {
  return CHAT_PERMISSION_MODES.find((mode) => mode === value) ?? "ask";
}

export interface ChatPermissionChange {
  stoppedBackgroundWork?: boolean;
  from: ChatPermissionMode;
  to: ChatPermissionMode;
  at: string;
}

export const CHAT_PERMISSION_BACKGROUND =
  "Wait for background work to finish before you choose a mode with more access.";

export const CHAT_PERMISSION_WAIT =
  "Wait for the messages to finish before changing permissions.";
export const CHAT_PERMISSION_MODEL =
  "Wait for the model change to finish before changing permissions.";

export const CHAT_PERMISSION_BUSY =
  "Stop the current turn to change the permission mode.";

export const CHAT_TITLE_MAX = 80;

export const CHAT_IDLE_STOP_MINUTES_DEFAULT = 10;

export const CHAT_PROCESS_CAP_DEFAULT = 2;

export const CHAT_IDLE_STOP_MINUTES_RANGE = { min: 1, max: 240 } as const;

export const CHAT_PROCESS_CAP_RANGE = { min: 1, max: 6 } as const;

export interface ChatSettings {
  idleStopMinutes: number;
  processCap: number;
}

export function chatCapRefusal(cap: number): string {
  return cap === 1
    ? "1 chat is working. Wait for it to finish, or stop it."
    : `${cap} chats are working. Wait for one to finish, or stop one.`;
}

export const CHAT_RESUME_LOST_NOTICE =
  "The old conversation could not resume. This is a new conversation in the same folder.";

export interface ChatWorktree {
  repo: string;
  branch: string;
}

export interface ChatWorktreeStatus {
  state: "clean" | "dirty" | "missing" | "unknown";
  changed: number;
  ignored?: number;
}

export interface ChatRepository {
  repository: boolean;
  base?: string;
}

export interface DeleteChatRequest {
  worktree: "keep" | "remove";
  discard?: number;
}

export interface DeleteChatResponse {
  worktree?: "kept" | "removed";
}

export interface ChatSummary {
  provider?: "claude" | "codex";
  id: string;
  title: string;
  folder: string;
  scratch: boolean;
  worktree?: ChatWorktree;
  state: SupervisorState;
  lastMessageAt: string;
  pinnedAt?: string;
  fromCardId?: string;
  ticketIds?: string[];
}

export interface ChatCardLink {
  cardId: string;
  board: BoardKey;
  title: string;
  kind: "from" | "ticket";
}

export interface UpdateChatRequest {
  title?: string;
  pinned?: boolean;
}

export interface ChatDetail extends ChatSummary {
  permissionChanges?: ChatPermissionChange[];
  permissionMode: ChatPermissionMode;
  modelChoice?: SessionModelChoice;
  claudeAccountId?: string;
  pendingClaudeAccountId?: string;
  accountPinned?: boolean;
  turnLost: boolean;
  cost: number;
  createdAt: string;
  updatedAt: string;
  links: ChatCardLink[];
}

export interface TicketDraft {
  title: string;
  description: string;
}

export interface MakeTicketRequest {
  board: BoardKey;
  title: string;
  description: string;
  link: boolean;
}

export interface MakeTicketResponse {
  cardId: string;
  board: BoardKey;
}

export interface ChatScratch {
  files: number | null;
}

export interface CreateChatRequest {
  provider?: "claude" | "codex";
  folder?: string;
  worktree?: boolean;
  trustFolder?: boolean;
  permissionMode: ChatPermissionMode;
  modelChoice?: SessionModelChoice;
  accountId?: string;
  text: string;
  attachments?: SessionAttachmentUpload[];
  fromCardId?: string;
}

export const CHAT_FOLDER_UNTRUSTED = "folder-untrusted";

export const CHAT_FOLDER_UNTRUSTED_REASON =
  "Claude does not trust this folder yet. Confirm that you trust it, then send again.";
