import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "../../services/domain/errors.js";
import {
  getChatSettings,
  updateChatSettings,
} from "../../services/infra/config-holder.js";
import { DISPATCH_DIR } from "../../services/infra/paths.js";
import { checkedInput } from "../../services/orchestration/session-input.js";
import {
  admitChat,
  chatRecord,
  insertChat,
  keepFailedFirstSend,
  requireChat,
  sendChatInput,
} from "./chat-stream.service.js";
import { listChatRows, type ChatRow } from "./data/index.js";
import type {
  ChatDetail,
  ChatSettings,
  ChatSummary,
  CreateChatInput,
} from "./dto/index.js";
import { chatTitle } from "./utils/index.js";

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
 */
async function pickedFolder(folder: string): Promise<string> {
  const invalid = new ValidationError("invalid-folder", {
    reason: "The folder does not exist or is not a folder.",
  });
  if (!path.isAbsolute(folder)) throw invalid;
  const real = await fsp.realpath(folder).catch(() => null);
  if (real === null || !(await fsp.stat(real)).isDirectory()) throw invalid;
  return real;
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
 * @remarks The message check, the folder check and the admission run before the record and the
 * scratch folder exist, because a refused create has no record to remove.
 */
export async function createChat(input: CreateChatInput): Promise<ChatDetail> {
  checkedInput(input.text, input.attachments ?? []);
  const id = randomUUID();
  const picked =
    input.folder === undefined ? undefined : await pickedFolder(input.folder);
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
  try {
    await sendChatInput(id, input.text, input.attachments ?? []);
  } catch (err) {
    await keepFailedFirstSend(
      id,
      input.text,
      input.attachments?.length ?? 0,
      err,
    );
  }
  return getChat(id);
}
