import {
  CHAT_FOLDER_UNTRUSTED,
  type ChatPermissionMode,
  type ChatSummary,
  type CreateChatRequest,
} from "../../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../../shared/session-attachments.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../../shared/types.js";
import {
  settingsModelOptions,
  type SessionModelChoice,
  type SessionModelState,
} from "../../../../shared/session-model.js";

export const SCRATCH_FOLDER_LABEL = "Scratch folder";

export const TRUST_FOLDER_TITLE = "Trust this folder?";

/** The body of the trust question for the real path of a folder. */
export function trustFolderBody(folder: string): string {
  return `Claude can read and run files in ${folder}. The project settings and hooks of this folder run in the chat.`;
}

/** The folder of a create that the server refused for trust, or null for any other result. */
export function untrustedFolder(result: {
  ok: boolean;
  error?: string | null;
  folder?: string;
}): string | null {
  return !result.ok &&
    result.error === CHAT_FOLDER_UNTRUSTED &&
    result.folder !== undefined
    ? result.folder
    : null;
}

export const RECENT_FOLDERS_MAX = 5;

export const PERMISSION_LABELS: Record<ChatPermissionMode, string> = {
  ask: "Ask before edits",
  skip: "Skip permission prompts",
};

/** The last segment of a folder path, or the scratch label for no folder. */
export function folderLabel(folder: string | null): string {
  if (folder === null) return SCRATCH_FOLDER_LABEL;
  const parts = folder.split("/").filter(Boolean);
  return parts.at(-1) ?? folder;
}

/** The folder a chat header shows: the scratch label for a scratch chat, else the path. */
export function chatFolderText(chat: Pick<ChatSummary, "folder" | "scratch">) {
  return chat.scratch ? SCRATCH_FOLDER_LABEL : chat.folder;
}

/**
 * The folders the home folder control offers: the workspaces, then the picked and recent chat folders.
 *
 * @remarks A scratch folder belongs to its own chat, so it is never offered again. A folder shows
 * once, under the workspaces when it is one. A folder picked in the browser leads the recent list,
 * so the control can mark it.
 */
export function folderChoices(
  workspaces: readonly string[],
  chats: readonly ChatSummary[],
  picked: string | null,
): { workspaces: string[]; recent: string[] } {
  const listed = [...new Set(workspaces)];
  const byNewest = [...chats]
    .filter((c) => !c.scratch)
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .map((c) => c.folder);
  const recent = [
    ...new Set(picked === null ? byNewest : [picked, ...byNewest]),
  ]
    .filter((f) => !listed.includes(f))
    .slice(0, RECENT_FOLDERS_MAX);
  return { workspaces: listed, recent };
}

/**
 * The model state the home model control shows before a chat exists.
 *
 * @remarks No process runs yet, so the options are the Settings list and nothing is busy.
 */
export function homeModelState(choice: SessionModelChoice): SessionModelState {
  return {
    model: choice.model ?? null,
    effort: choice.effort ?? null,
    options: settingsModelOptions(),
    source: "settings",
    busy: false,
  };
}

/**
 * The account the home composer shows: the pick, else the active account, else none while the list loads.
 *
 * @remarks Only a pick goes in the create request, so a chat with no pick follows the active account.
 */
export function homeAccountId(
  accounts: readonly { id: string; inUse: boolean }[] | undefined,
  picked: string | null,
): string | undefined {
  if (picked !== null) return picked;
  if (accounts === undefined) return undefined;
  return accounts.find((a) => a.inUse)?.id ?? DEFAULT_CLAUDE_ACCOUNT_ID;
}

/**
 * Whether the chat home holds Send for a chat about a ticket while the card or its board folders load.
 *
 * @remarks A Send before the folders load starts a scratch chat, not a chat in the board folder.
 */
export function homeSendHeld(input: {
  fromCardId: string | undefined;
  folderPicked: boolean;
  cardLoading: boolean;
  foldersLoading: boolean;
}): boolean {
  return (
    input.fromCardId !== undefined &&
    !input.folderPicked &&
    (input.cardLoading || input.foldersLoading)
  );
}

/**
 * The body of the request that makes a chat.
 *
 * @remarks A scratch chat sends no folder, so the server makes the folder. An empty model choice is
 * left out, so the server uses its default.
 */
export function createChatRequest(input: {
  text: string;
  attachments: SessionAttachmentUpload[];
  folder: string | null;
  trustFolder?: boolean;
  permissionMode: ChatPermissionMode;
  modelChoice: SessionModelChoice;
  accountId?: string | null;
  fromCardId?: string | null;
}): CreateChatRequest {
  return {
    text: input.text,
    ...(input.fromCardId == null ? {} : { fromCardId: input.fromCardId }),
    permissionMode: input.permissionMode,
    ...(input.accountId == null ? {} : { accountId: input.accountId }),
    ...(input.folder === null ? {} : { folder: input.folder }),
    ...(input.folder !== null && input.trustFolder === true
      ? { trustFolder: true }
      : {}),
    ...(input.modelChoice.model === undefined &&
    input.modelChoice.effort === undefined
      ? {}
      : { modelChoice: input.modelChoice }),
    ...(input.attachments.length === 0
      ? {}
      : { attachments: input.attachments }),
  };
}
