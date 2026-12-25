import { failedFirstText, storeFailedFirst } from "../chat-queue/index.js";
import {
  DEFAULT_PROVIDER_ID,
  sessionProvider,
} from "../../../shared/active-session.js";
import type { DelegatedChat } from "./delegation.service.js";
import { pickedFolder } from "./chat-folder.service.js";
import {
  requireChatRepository,
  withChatWorktree,
  deleteWorktreeChat,
  worktreeStatusForChat,
} from "./chat-worktree.service.js";
import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import {
  CHAT_FOLDER_UNTRUSTED,
  CHAT_FOLDER_UNTRUSTED_REASON,
  CHAT_TITLE_MAX,
  CHAT_PERMISSION_MODES,
} from "../../../shared/chats.js";
import { hasDispatchMarker } from "../../../shared/marker-key.js";
import { ITEM_DESCRIPTION_MAX } from "../../../shared/orchestrator-limits.js";
import { TRANSCRIPT_PAGE_MAX } from "../../../shared/transcript-events.js";
import { canonicalAccountId } from "../../services/orchestration/claude-accounts.js";
import { selectAccount } from "../../services/domain/account-selection.js";
import { expireLimit } from "../../services/domain/account-state.js";
import {
  checkedInput,
  decodeAttachments,
} from "../../services/orchestration/session-input.js";
import { createTicket } from "../../services/orchestration/ticket-create.js";
import { DISPATCH_DIR, patchConfig } from "../../shared/config/index.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import { MARKER_ERROR } from "../../shared/http/index.js";
import { withTurnAdmission } from "../updates/index.js";
import { assertUsableAccount } from "../accounts/index.js";
import {
  calls,
  admitChat,
  assertNewChatModel,
  changeChat,
  chatAccountView,
  chatRecord,
  chatSettings,
  chatStreamTools,
  chatTranscriptPage,
  insertChat,
  removeChat,
  withChatDeletion,
  requireChat,
  chatKey,
  sendChatInput,
} from "./chat-stream.service.js";
import {
  boardFolders,
  getBoardRow,
  getCardRow,
  listBoardRows,
  listChatRows,
  type ChatRow,
} from "./data/index.js";
import type {
  ChatCardLink,
  DeleteChatInput,
  DeleteChatResponse,
  ChatDetail,
  ChatSettings,
  ChatSummary,
  CreateChatInput,
  MakeTicketInput,
  MakeTicketResponse,
  TicketDraft,
  UpdateChatInput,
} from "./dto/index.js";
import {
  chatOrder,
  chatTitle,
  linkedDescription,
  renamedTitle,
  ticketDraft,
} from "./utils/index.js";

const TITLE_REFUSAL = `A chat title needs 1 to ${CHAT_TITLE_MAX} characters on one line.`;

function toSummary(chat: ChatRow): ChatSummary {
  return {
    ...(sessionProvider(chat) === "codex" && { provider: "codex" as const }),
    id: chat.id,
    title: chat.title,
    folder: chat.folder,
    scratch: chat.scratch,
    ...(chat.worktree ? { worktree: { ...chat.worktree } } : {}),
    state: chat.state,
    lastMessageAt: chat.lastMessageAt,
    ...(chat.pinnedAt === undefined ? {} : { pinnedAt: chat.pinnedAt }),
    ...(chat.fromCardId === undefined ? {} : { fromCardId: chat.fromCardId }),
    ...(chat.ticketIds?.length ? { ticketIds: [...chat.ticketIds] } : {}),
  };
}

function chatLinks(chat: ChatRow): ChatCardLink[] {
  const refs = [
    ...(chat.fromCardId === undefined
      ? []
      : [{ cardId: chat.fromCardId, kind: "from" as const }]),
    ...(chat.ticketIds ?? []).map((cardId) => ({
      cardId,
      kind: "ticket" as const,
    })),
  ];
  return refs.flatMap(({ cardId, kind }) => {
    const card = getCardRow(cardId);
    return card
      ? [{ cardId, board: card.boardKey, title: card.title, kind }]
      : [];
  });
}

/** The Claude session id stays on the server. */
function toDetail(chat: ChatRow): ChatDetail {
  return {
    ...toSummary(chat),
    links: chatLinks(chat),
    permissionMode: chat.permissionMode,
    ...(chat.modelChoice ? { modelChoice: chat.modelChoice } : {}),
    ...chatAccountView(chat),
    turnLost: chat.turnLost,
    cost: chat.cost,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
}

export function readChatSettings(): ChatSettings {
  return chatSettings();
}

export function saveChatSettings(settings: ChatSettings): ChatSettings {
  patchConfig({
    chatIdleStopMinutes: settings.idleStopMinutes,
    chatProcessCap: settings.processCap,
  });
  return chatSettings();
}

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

/** The scratch folder of a chat. See docs/adr/chat-folders.md. */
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

/** Delete a chat. See docs/adr/chat-folders.md. */
export function deleteChat(
  id: string,
  input: DeleteChatInput = { worktree: "keep" },
): Promise<DeleteChatResponse | void> {
  return withChatDeletion(id, async (row, remove) => {
    if (row.worktree) return deleteWorktreeChat(row, input, remove);
    const chat = await remove();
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
  });
}

/** The count of files in the scratch folder that a delete of the chat removes. See docs/adr/chat-folders.md. */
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

export function chatWorktreeStatus(id: string) {
  return worktreeStatusForChat(requireChat(id));
}

export function getChat(id: string): ChatDetail {
  return toDetail(requireChat(id));
}

/**
 * The ticket draft of a chat, read from the first and the last page of its transcript with no model call.
 *
 * @remarks The tail page alone does not hold the first message of a long chat.
 */
export async function chatTicketDraft(id: string): Promise<TicketDraft> {
  const chat = requireChat(id);
  const head = await chatTranscriptPage(id, {
    before: TRANSCRIPT_PAGE_MAX,
    limit: TRANSCRIPT_PAGE_MAX,
  });
  const tail = await chatTranscriptPage(id, { limit: TRANSCRIPT_PAGE_MAX });
  return ticketDraft(
    {
      title: chat.title,
      folder: chat.folder,
      failedText: failedFirstText(id),
      agent: chatStreamTools.lookupProvider(sessionProvider(chat)).label,
    },
    [...head.events, ...tail.events],
  );
}

/**
 * Make a ticket on a board from a chat, and keep the card id on the chat.
 *
 * @remarks Check the final description because its link includes the chat title. Each call
 * creates a card, so keep all ticket links. Return the card even if the chat write fails to
 * prevent a duplicate on retry.
 */
export async function makeChatTicket(
  id: string,
  input: MakeTicketInput,
): Promise<MakeTicketResponse> {
  const chat = requireChat(id);
  const board = getBoardRow(input.board);
  if (!board) throw new ValidationError("unknown-board");
  if (board.archived) throw new ConflictError("board-archived");
  const fullDescription = input.link
    ? linkedDescription(input.description, chat.title)
    : input.description;
  if (hasDispatchMarker(fullDescription)) {
    throw new ValidationError(MARKER_ERROR);
  }
  if (fullDescription.length > ITEM_DESCRIPTION_MAX) {
    throw new ValidationError("invalid-description");
  }
  const card = await createTicket(input.board, {
    title: input.title,
    fullDescription,
  });
  await changeChat(id, (c) => {
    c.ticketIds = [...(c.ticketIds ?? []), card.id];
  }).catch((err: unknown) => {
    console.warn(
      `[chats] ticket ${card.id} made, chat link not kept: ${errCode(err)}`,
    );
  });
  return { cardId: card.id, board: input.board };
}

/** Refuse a picked folder that Claude does not trust yet and that is no repository of a board, unless the person confirmed the trust. See docs/adr/chat-folders.md. */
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

async function scratchFolder(id: string): Promise<string> {
  const dir = path.join(DISPATCH_DIR, "chats", id);
  await fsp.mkdir(dir, { recursive: true });
  return fsp.realpath(dir);
}

/** Make a chat and send its first message. See docs/adr/chat-first-send.md. */
export function createChat(input: CreateChatInput): Promise<ChatDetail> {
  return withTurnAdmission(() => createAndSend(input));
}

const CODEX_NOTICE =
  "Claude is at its usage limit. This chat started on Codex. To use Claude, pick it in a new chat when the limit resets.";

async function claudeExhausted(): Promise<boolean> {
  const accounts = await chatStreamTools.candidates();
  const now = new Date(chatStreamTools.now());
  const chain = accounts.map((entry) => ({
    id: entry.id,
    ...expireLimit(entry, now),
  }));
  return (
    chain.some((entry) => entry.state === "limited") &&
    selectAccount(chain, now).exhausted
  );
}

async function useCodexFallback(input: CreateChatInput): Promise<boolean> {
  if (
    input.provider !== undefined ||
    input.accountId !== undefined ||
    !CHAT_PERMISSION_MODES.includes(input.permissionMode) ||
    input.text.trimStart().startsWith("/")
  )
    return false;

  try {
    if (!(await claudeExhausted())) return false;
    const files = decodeAttachments(input.attachments ?? []);
    if (files.some((file) => file.type.kind === "image")) return false;
    const codex = chatStreamTools.lookupProvider("codex");
    if ((await codex.detect()).state !== "ready") return false;
    const usage = await codex.account.usage();
    return (
      usage?.atLimit === false &&
      usage.ordinaryUsageAllowed !== false &&
      (await claudeExhausted())
    );
  } catch {
    return false;
  }
}

export const chatDelegation = {
  allowed(id: string) {
    const chat = chatRecord(id);
    return !!chat && !chat.parent && sessionProvider(chat) === "claude";
  },
  delegate(id: string, request: string | number, task: string, model?: string) {
    const caller = requireChat(id);
    if (caller.parent || sessionProvider(caller) !== "claude")
      throw new ConflictError("delegation-refused");
    return calls.delegate(id, request, task, model, (child) =>
      withTurnAdmission(() =>
        createAndSend(
          {
            provider: "codex",
            permissionMode: "ask",
            folder: caller.folder,
            text: child.task,
            ...(child.model && { modelChoice: { model: child.model } }),
          },
          child,
        ),
      ),
    );
  },
  read: (
    id: string,
    name: "wait" | "call_status" | "cancel_call",
    callId: string,
  ) => calls.read(id, name, callId),
  clear: () => calls.clear(),
};

async function createAndSend(
  input: CreateChatInput,
  child?: DelegatedChat,
): Promise<ChatDetail> {
  if (input.provider === "codex") {
    if (input.permissionMode !== "ask")
      throw new ValidationError("invalid-permission-mode");
    if (input.accountId !== undefined)
      throw new ValidationError("invalid-account");
    const { state } = await chatStreamTools
      .lookupProvider(input.provider)
      .detect();
    if (state !== "ready")
      throw new ConflictError("provider-not-ready", { reason: state });
    if (child) {
      const usage = await chatStreamTools
        .lookupProvider("codex")
        .account.usage();
      if (usage?.atLimit || usage?.ordinaryUsageAllowed === false)
        throw new ConflictError("codex-usage-limit");
    }
  }
  const picked = input.worktree
    ? await requireChatRepository(input.folder).catch((err: unknown) => {
        if (err instanceof ValidationError && err.code === "invalid-folder")
          throw new ValidationError("not-a-repository");
        throw err;
      })
    : input.folder === undefined
      ? undefined
      : await pickedFolder(input.folder);
  if (picked !== undefined && input.provider !== "codex") {
    await assertFolderTrusted(
      picked,
      input.trustFolder === true,
      input.accountId,
    );
  }
  const moved = await useCodexFallback(input);
  const provider = moved ? "codex" : (input.provider ?? DEFAULT_PROVIDER_ID);
  const modelChoice = moved ? undefined : input.modelChoice;
  const notice = moved ? CODEX_NOTICE : undefined;
  await checkedInput(
    input.text,
    input.attachments ?? [],
    picked ?? "",
    "stream",
    provider,
  );
  if (input.fromCardId !== undefined && !getCardRow(input.fromCardId)) {
    throw new ValidationError("unknown-card");
  }
  const id = child?.id ?? randomUUID();
  if (modelChoice) await assertNewChatModel(id, modelChoice, provider);
  if (input.accountId !== undefined) await assertUsableAccount(input.accountId);
  await admitChat(id, provider);
  child?.signal.throwIfAborted();

  const now = new Date().toISOString();
  const row: Omit<ChatRow, "folder"> = {
    provider,
    id,
    title: chatTitle(input.text),
    scratch: picked === undefined,
    ...(child && { parent: child.parent }),
    permissionMode: moved ? "ask" : input.permissionMode,
    ...(modelChoice ? { modelChoice } : {}),
    ...(input.accountId === undefined
      ? {}
      : { pickedAccountId: canonicalAccountId(input.accountId) }),
    ...(input.fromCardId === undefined ? {} : { fromCardId: input.fromCardId }),
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  };
  if (input.worktree && picked) {
    await withChatWorktree(id, picked, (folder, worktree) =>
      insertChat({ ...row, folder, worktree }, notice),
    );
  } else {
    const folder = picked ?? (await scratchFolder(id));
    await insertChat({ ...row, folder }, notice);
  }
  if (child?.signal.aborted) {
    await removeChat(id);
    child.signal.throwIfAborted();
  }
  try {
    const sent = await sendChatInput(
      id,
      input.text,
      input.attachments ?? [],
      true,
    );
    if (child && (sent === "failed" || sent === "held" || sent === "removed"))
      throw new ConflictError("not-sent");
  } catch (error) {
    if (child || input.attachments?.length) throw error;
    storeFailedFirst(id, chatKey(id), input.text);
  }
  return getChat(id);
}
