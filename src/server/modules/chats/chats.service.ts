import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import {
  CHAT_FOLDER_UNTRUSTED,
  CHAT_FOLDER_UNTRUSTED_REASON,
  CHAT_TITLE_MAX,
} from "../../../shared/chats.js";
import { canonicalAccountId } from "../../services/orchestration/claude-accounts.js";
import { checkedInput } from "../../services/orchestration/session-input.js";
import { DISPATCH_DIR, patchConfig } from "../../shared/config/index.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import { assertUsableAccount } from "../accounts/index.js";
import {
  admitChat,
  assertNewChatModel,
  changeChat,
  chatAccountView,
  chatRecord,
  chatSettings,
  chatStreamTools,
  insertChat,
  removeChat,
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
  UpdateChatInput,
} from "./dto/index.js";
import { chatOrder, chatTitle, renamedTitle } from "./utils/index.js";

const ROOT_FOLDER_REFUSAL =
  "A chat cannot run in the root folder of the disk. Pick a project folder.";

const TITLE_REFUSAL = `A chat title needs 1 to ${CHAT_TITLE_MAX} characters on one line.`;

/** The list view of a chat record. */
function toSummary(chat: ChatRow): ChatSummary {
  return {
    id: chat.id,
    title: chat.title,
    folder: chat.folder,
    scratch: chat.scratch,
    state: chat.state,
    lastMessageAt: chat.lastMessageAt,
    ...(chat.pinnedAt === undefined ? {} : { pinnedAt: chat.pinnedAt }),
  };
}

/** The detail view of a chat record; the Claude session id stays on the server. */
function toDetail(chat: ChatRow): ChatDetail {
  return {
    ...toSummary(chat),
    permissionMode: chat.permissionMode,
    ...(chat.modelChoice ? { modelChoice: chat.modelChoice } : {}),
    ...chatAccountView(chat),
    turnLost: chat.turnLost,
    ...(chat.firstSendFailed ? { firstSendFailed: true } : {}),
    cost: chat.cost,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
}

/** The chat idle stop minutes and process cap that apply now. */
export function readChatSettings(): ChatSettings {
  return chatSettings();
}

/** Store the chat settings; the idle timer and the next admission read them at once. */
export function saveChatSettings(settings: ChatSettings): ChatSettings {
  patchConfig({
    chatIdleStopMinutes: settings.idleStopMinutes,
    chatProcessCap: settings.processCap,
  });
  return chatSettings();
}

/** Every chat in list order: the pinned chats, then the newest message first. */
export function listChats(): ChatSummary[] {
  return chatOrder(
    listChatRows().flatMap((row) => chatRecord(row.id) ?? []),
  ).map(toSummary);
}

/**
 * Rename a chat, pin it or unpin it, and answer the chat.
 *
 * @remarks A second pin keeps the first pin time, so the pin order does not change on a repeat.
 */
export async function updateChat(
  id: string,
  input: UpdateChatInput,
): Promise<ChatDetail> {
  requireChat(id);
  const title =
    input.title === undefined ? undefined : renamedTitle(input.title);
  if (title === null) {
    throw new ValidationError("invalid-title", {
      reason: TITLE_REFUSAL,
      message: TITLE_REFUSAL,
    });
  }
  await changeChat(id, (c) => {
    if (title !== undefined) c.title = title;
    if (input.pinned === true) {
      c.pinnedAt ??= new Date(chatStreamTools.now()).toISOString();
    }
    if (input.pinned === false) delete c.pinnedAt;
  });
  return getChat(id);
}

/**
 * The scratch folder of a chat, or null for a picked folder or a scratch path outside its place.
 *
 * @remarks The path must be the scratch folder of this chat id under the real Dispatch folder,
 * and a real folder, not a link, so a changed record or a planted link cannot point a delete or a
 * count at another folder. A missing folder still counts as owned, because nothing is there to follow.
 */
async function ownScratchFolder(chat: ChatRow): Promise<string | null> {
  if (!chat.scratch) return null;
  const scratchRoot = await fsp
    .realpath(path.join(DISPATCH_DIR, "chats"))
    .catch(() => null);
  if (scratchRoot === null || chat.folder !== path.join(scratchRoot, chat.id)) {
    return null;
  }
  const stat = await fsp
    .lstat(chat.folder)
    .catch((err: unknown) => (errCode(err) === "ENOENT" ? "missing" : null));
  return stat === "missing" || stat?.isDirectory() === true
    ? chat.folder
    : null;
}

/**
 * Delete a chat: stop its process, then delete the record and the scratch folder.
 *
 * @remarks The Claude conversation file stays, so the CLI can still resume it.
 */
export async function deleteChat(id: string): Promise<void> {
  const chat = await removeChat(id);
  if (!chat.scratch) return;
  const folder = await ownScratchFolder(chat);
  if (folder === null) {
    console.warn("[chats] delete kept a scratch folder outside its place");
    return;
  }
  await fsp
    .rm(folder, { recursive: true, force: true })
    .catch((err: unknown) => {
      console.warn(`[chats] delete kept the scratch folder: ${errCode(err)}`);
    });
}

/**
 * The count of files in the scratch folder that a delete of the chat removes, or null when a delete keeps the folder.
 *
 * @remarks A folder that a delete removes but that cannot be read counts 0, so null means only that the folder stays.
 */
export async function chatScratchFiles(id: string): Promise<number | null> {
  const folder = await ownScratchFolder(requireChat(id));
  if (folder === null) return null;
  const entries = await fsp
    .readdir(folder, { recursive: true, withFileTypes: true })
    .catch(() => null);
  return entries?.filter((e) => e.isFile()).length ?? 0;
}

/** The error code of a failed file call, never its message, which holds a path. */
function errCode(err: unknown): string {
  return (err as NodeJS.ErrnoException | null)?.code ?? "unknown";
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
  accountId: string | undefined,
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
  if (await chatStreamTools.claudeTrusts(folder, accountId)) return;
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
 * `sendChatInput` keeps it on the record. A picked account pins the chat; with no pick nothing is
 * stored and each launch uses the active account.
 */
export async function createChat(input: CreateChatInput): Promise<ChatDetail> {
  checkedInput(input.text, input.attachments ?? []);
  const id = randomUUID();
  if (input.modelChoice) assertNewChatModel(id, input.modelChoice);
  if (input.accountId !== undefined) await assertUsableAccount(input.accountId);
  const picked =
    input.folder === undefined ? undefined : await pickedFolder(input.folder);
  if (picked !== undefined) {
    await assertFolderTrusted(
      picked,
      input.trustFolder === true,
      input.accountId,
    );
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
    ...(input.accountId === undefined
      ? {}
      : { pickedAccountId: canonicalAccountId(input.accountId) }),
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
