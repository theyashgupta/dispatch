import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import {
  CHAT_FOLDER_UNTRUSTED,
  CHAT_FOLDER_UNTRUSTED_REASON,
} from "../../../shared/chats.js";
import {
  ConflictError,
  ValidationError,
} from "../../services/domain/errors.js";
import {
  getChatSettings,
  updateChatSettings,
} from "../../services/infra/config-holder.js";
import { DISPATCH_DIR } from "../../services/infra/paths.js";
import { checkedInput } from "../../services/orchestration/session-input.js";
import {
  admitChat,
  assertNewChatModel,
  chatRecord,
  chatStreamTools,
  insertChat,
  requireChat,
  sendChatInput,
} from "./chat-stream.service.js";
import {
  boardFolders,
  listBoardRows,
  listChatRows,
  type ChatRow,
} from "./data/index.js";
import type {
  ChatDetail,
  ChatSettings,
  ChatSummary,
  CreateChatInput,
} from "./dto/index.js";
import { chatTitle } from "./utils/index.js";

const ROOT_FOLDER_REFUSAL =
  "A chat cannot run in the root folder of the disk. Pick a project folder.";

/** The list view of a chat record. */
function toSummary(chat: ChatRow): ChatSummary {
  return {
    id: chat.id,
    title: chat.title,
    folder: chat.folder,
    scratch: chat.scratch,
    state: chat.state,
    lastMessageAt: chat.lastMessageAt,
  };
}

/** The detail view of a chat record; the Claude session id stays on the server. */
function toDetail(chat: ChatRow): ChatDetail {
  return {
    ...toSummary(chat),
    permissionMode: chat.permissionMode,
    ...(chat.modelChoice ? { modelChoice: chat.modelChoice } : {}),
    ...(chat.claudeAccountId ? { claudeAccountId: chat.claudeAccountId } : {}),
    turnLost: chat.turnLost,
    ...(chat.firstSendFailed ? { firstSendFailed: true } : {}),
    cost: chat.cost,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
}

/** The chat idle stop minutes and process cap that apply now. */
export function readChatSettings(): ChatSettings {
  return getChatSettings();
}

/** Store the chat settings; the idle timer and the next admission read them at once. */
export function saveChatSettings(settings: ChatSettings): ChatSettings {
  updateChatSettings(settings);
  return getChatSettings();
}

/** Every chat, the newest message first. */
export function listChats(): ChatSummary[] {
  return listChatRows()
    .map((row) => chatRecord(row.id) ?? row)
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .map(toSummary);
}

/** One chat, or the typed 404 `unknown-chat`. */
export function getChat(id: string): ChatDetail {
  return toDetail(requireChat(id));
}

/**
 * The real path of a folder that the person picked, or the typed 400 `invalid-folder`.
 *
 * @remarks The root check runs on the real path, so a link to `/` is refused too.
 */
async function pickedFolder(folder: string): Promise<string> {
  const invalid = new ValidationError("invalid-folder", {
    reason: "The folder does not exist or is not a folder.",
  });
  if (!path.isAbsolute(folder)) throw invalid;
  const real = await fsp.realpath(folder).catch(() => null);
  if (real === null || !(await fsp.stat(real)).isDirectory()) throw invalid;
  if (real === path.parse(real).root) {
    throw new ValidationError("invalid-folder", {
      reason: ROOT_FOLDER_REFUSAL,
      message: ROOT_FOLDER_REFUSAL,
    });
  }
  return real;
}

/**
 * Refuse a picked folder that Claude does not trust yet and that is no repository of a board,
 * unless the person confirmed the trust.
 *
 * @remarks A board folder matches on its real path only, so a near name never skips the question.
 * The refusal carries the real path, because that is the folder the chat runs in.
 */
async function assertFolderTrusted(
  folder: string,
  confirmed: boolean,
): Promise<void> {
  if (confirmed) return;
  const keys = new Set([
    DEFAULT_BOARD_KEY,
    ...listBoardRows().map((b) => b.key),
  ]);
  const stored = [...keys].flatMap((key) => boardFolders(key));
  const real = await Promise.all(
    stored.map((f) => fsp.realpath(f).catch(() => null)),
  );
  if (real.includes(folder)) return;
  if (await chatStreamTools.claudeTrusts(folder)) return;
  throw new ConflictError(CHAT_FOLDER_UNTRUSTED, {
    folder,
    reason: CHAT_FOLDER_UNTRUSTED_REASON,
    message: CHAT_FOLDER_UNTRUSTED_REASON,
  });
}

/** Make the scratch folder of one chat and answer its real path. */
async function scratchFolder(id: string): Promise<string> {
  const dir = path.join(DISPATCH_DIR, "chats", id);
  await fsp.mkdir(dir, { recursive: true });
  return fsp.realpath(dir);
}

/**
 * Make a chat and send its first message.
 *
 * @remarks The checks and the admission run before the record and the scratch folder exist,
 * because a refused create has no record to remove. A failed first send is not an error here:
 * `sendChatInput` keeps it on the record.
 */
export async function createChat(input: CreateChatInput): Promise<ChatDetail> {
  checkedInput(input.text, input.attachments ?? []);
  const id = randomUUID();
  if (input.modelChoice) assertNewChatModel(id, input.modelChoice);
  const picked =
    input.folder === undefined ? undefined : await pickedFolder(input.folder);
  if (picked !== undefined) {
    await assertFolderTrusted(picked, input.trustFolder === true);
  }
  await admitChat(id);
  const folder = picked ?? (await scratchFolder(id));
  const now = new Date().toISOString();
  await insertChat({
    id,
    title: chatTitle(input.text),
    folder,
    scratch: picked === undefined,
    permissionMode: input.permissionMode,
    ...(input.modelChoice ? { modelChoice: input.modelChoice } : {}),
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  await sendChatInput(id, input.text, input.attachments ?? [], true).catch(
    () => undefined,
  );
  return getChat(id);
}
