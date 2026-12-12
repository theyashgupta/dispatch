import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../shared/board-key.js";
import {
  chatCapRefusal,
  CHAT_IDLE_STOP_MINUTES_DEFAULT,
  CHAT_PROCESS_CAP_DEFAULT,
  CHAT_RESUME_LOST_NOTICE,
  type ChatSettings,
} from "../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import type {
  SessionModelChoice,
  SessionModelResult,
  SessionModelState,
} from "../../../shared/session-model.js";
import type { TranscriptPage } from "../../../shared/transcript-events.js";
import type {
  StreamAnswer,
  StreamStatus,
} from "../../../shared/stream-session.js";
import {
  DEFAULT_CLAUDE_ARGS,
  type SupervisorState,
} from "../../../shared/types.js";
import { readMemory } from "../../adapters/memory-sampler.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import {
  hasAcceptedTrust,
  resolveTranscriptPath,
} from "../../shared/claude/index.js";
import { buildClaudeLaunch } from "../../services/domain/claude-launch.js";
import { parseClaudeArgs } from "../../services/domain/claude-args.js";
import { modelChoiceArgs } from "../../services/domain/group-launch.js";
import type { PolicyCheck } from "../../services/domain/orchestrator-policy.js";
import {
  getOrchestrationConfig,
  vaultSettingsJson,
} from "../../shared/config/index.js";
import {
  ConflictError,
  HttpError,
  InternalError,
  NotFoundError,
} from "../../shared/errors/index.js";
import {
  getActiveAccountId,
  resolveLaunchAccount,
} from "../../services/orchestration/claude-accounts.js";
import {
  memoryCheckFor,
  recordSample,
} from "../../services/orchestration/memory-governor.js";
import {
  streamSendInput,
  type InputResult,
} from "../../services/orchestration/session-input.js";
import {
  assertOffered,
  setOwnerStreamModel,
  streamSessionModelState,
} from "../../services/orchestration/session-model.js";
import {
  ownedTranscriptPage,
  setTranscriptOwner,
} from "../../services/orchestration/session-transcript.js";
import {
  answerStream,
  interruptStream,
  setStreamOwner,
  stopStream,
  streamBusy,
  streamLaunching,
  streamStatus,
  type StreamLaunch,
  type StreamOwnerPort,
} from "../../services/orchestration/stream-session.js";
import { configDirOf } from "../../services/orchestration/supervisor-transcript.js";
import {
  prepareAccountDir,
  STREAM_ARGS,
  streamChildEnv,
} from "../../shared/stream-launch.js";
import {
  deleteChatRow,
  getChatRow,
  listChatRows,
  putChatRow,
  type ChatRow,
} from "./data/index.js";
import {
  chatClaudeArgs,
  idleChatsToStop,
  oldestIdleChat,
  type LiveChat,
} from "./utils/index.js";

const PREFIX = "chat";
const IDLE_TICK_MS = 30_000;
const ASKING = new Set<SupervisorState>(["needs_input", "permission_prompt"]);
const QUESTION_OPEN = "Claude asked a question. Answer it first.";
const CLAUDE_MISSING = "Claude Code is not installed or not on PATH";

/** The stream session id and transcript key of a chat. */
export function chatKey(id: string): string {
  return `${PREFIX}:${id}`;
}

/**
 * Check the memory floor and the swap ceiling of the default board policy, on a new reading when `fresh`.
 *
 * @remarks A stop frees memory only after the sampler reads again, so the check after a stop takes its own reading.
 */
async function chatMemoryCheck(fresh: boolean): Promise<PolicyCheck> {
  if (fresh) {
    const sample = await readMemory().catch(() => null);
    if (sample !== null) recordSample(sample);
  }
  const { memoryFloorMb, swapCeilingMb } =
    defaultBoardPolicy(DEFAULT_BOARD_KEY);
  return memoryCheckFor({ memoryFloorMb, swapCeilingMb });
}

/**
 * True when Claude Code already trusts the folder for the account a new chat launches on.
 *
 * @remarks An account that does not resolve counts as no trust: the person confirms, and the
 * launch then fails on the account as a failed first send.
 */
async function claudeTrusts(folder: string): Promise<boolean> {
  const account = await resolveLaunchAccount(getActiveAccountId()).catch(
    () => null,
  );
  return account !== null && hasAcceptedTrust(folder, account.configDir);
}

export const chatStreamTools = {
  resolveClaude: () => resolveBinaryPath("claude"),
  resolveAccount: resolveLaunchAccount,
  claudeTrusts,
  prepareAccountDir,
  memoryCheck: chatMemoryCheck,
  stopStream,
  now: () => Date.now(),
};

const records = new Map<string, ChatRow>();
const lastActive = new Map<string, number>();
const sending = new Map<string, number>();
const stopping = new Map<string, Promise<void>>();
const firstSends = new Map<string, { text: string; attachments: number }>();
const deleted = new Set<string>();
let admission: Promise<unknown> = Promise.resolve();

/** The chat idle stop minutes and process cap that apply now, with the defaults for a key the config does not have. */
export function chatSettings(): ChatSettings {
  const config = getOrchestrationConfig();
  return {
    idleStopMinutes:
      config?.chatIdleStopMinutes ?? CHAT_IDLE_STOP_MINUTES_DEFAULT,
    processCap: config?.chatProcessCap ?? CHAT_PROCESS_CAP_DEFAULT,
  };
}

/**
 * The record of a chat, from memory after the first read.
 *
 * @remarks The stream port reads records synchronously and writes them back to back without a wait, so
 * the record in memory is the truth and each write puts the whole row. A deleted chat has no record,
 * so a late port write or send cannot read the row back from the store and write it again.
 */
export function chatRecord(id: string): ChatRow | undefined {
  if (deleted.has(id)) return undefined;
  const cached = records.get(id);
  if (cached) return cached;
  const row = getChatRow(id);
  if (row) records.set(id, row);
  return row;
}

/** The record of a chat, or the typed 404 `unknown-chat`. */
export function requireChat(id: string): ChatRow {
  const chat = chatRecord(id);
  if (!chat) throw new NotFoundError("unknown-chat");
  return chat;
}

/**
 * Change the record in memory now, then write the whole row to the store.
 *
 * @remarks During a delete the change stays in memory only, so a delete that fails can write it and
 * a delete that passes writes no row again.
 */
function writeChat(id: string, change: (chat: ChatRow) => void): Promise<void> {
  const removing = deleted.has(id);
  const chat = removing ? records.get(id) : chatRecord(id);
  if (!chat) return Promise.resolve();
  change(chat);
  chat.updatedAt = new Date(chatStreamTools.now()).toISOString();
  return removing ? Promise.resolve() : putChatRow({ ...chat });
}

/**
 * Change a chat record that the person edits, and wait for the write.
 *
 * @remarks It goes through the record in memory, so the next port write keeps the change.
 */
export async function changeChat(
  id: string,
  change: (chat: ChatRow) => void,
): Promise<void> {
  requireChat(id);
  await writeChat(id, change);
}

/**
 * Stop the process of a chat, forget it in memory and delete its row, and answer the record as it was.
 *
 * @remarks The id is marked first, so a send or a launch during the stop finds no chat and a port
 * write changes only the record in memory. A process that is still alive after the stop, or a
 * failed row delete, clears the mark, writes the record and throws, so a second delete can try again.
 */
export async function removeChat(id: string): Promise<ChatRow> {
  const chat = { ...requireChat(id) };
  const key = chatKey(id);
  deleted.add(id);
  try {
    await stopChat(id);
    if (streamStatus(id, key).alive || streamLaunching(key)) {
      throw new InternalError("chat-delete-failed");
    }
    await deleteChatRow(id);
  } catch (err) {
    deleted.delete(id);
    await writeChat(id, () => {}).catch((writeErr: unknown) => {
      console.warn(`[chats] kept record write failed: ${String(writeErr)}`);
    });
    throw err;
  }
  records.delete(id);
  lastActive.delete(id);
  firstSends.delete(id);
  return chat;
}

/** The transcript file of the conversation of a chat, or null when it has none on disk. */
export function chatTranscriptFile(
  chat: Pick<ChatRow, "claudeAccountId" | "claudeSessionId" | "folder">,
): Promise<string | null> {
  if (chat.claudeSessionId === undefined) return Promise.resolve(null);
  return resolveTranscriptPath({
    configDir: configDirOf(chat),
    cwd: chat.folder,
    claudeSessionId: chat.claudeSessionId,
    exact: true,
  });
}

/**
 * Keep a new chat record and write it.
 */
export function insertChat(row: ChatRow): Promise<void> {
  records.set(row.id, row);
  return putChatRow({ ...row });
}

/**
 * The chats that have a process or a process that starts, with what makes each one busy.
 *
 * @remarks A send in flight counts as busy, so no stop ends a process between the send check and the write.
 */
function liveChats(exclude?: string): LiveChat[] {
  const live: LiveChat[] = [];
  for (const id of records.keys()) {
    if (id === exclude) continue;
    const key = chatKey(id);
    const launching = streamLaunching(key);
    const status = streamStatus(id, key);
    if (!status.alive && !launching) continue;
    live.push({
      id,
      busy:
        launching ||
        streamBusy(key) ||
        status.queued > 0 ||
        (sending.get(id) ?? 0) > 0,
      idleSince: lastActive.get(id) ?? 0,
    });
  }
  return live;
}

/**
 * Stop the process of a chat with no notice; a second call joins the stop that runs.
 */
function stopChat(id: string): Promise<void> {
  let pending = stopping.get(id);
  if (!pending) {
    pending = chatStreamTools
      .stopStream(chatKey(id))
      .catch((err: unknown) => {
        console.warn(`[chats] stop failed: ${(err as Error).message}`);
      })
      .finally(() => stopping.delete(id));
    stopping.set(id, pending);
  }
  return pending;
}

/** A 409 that carries the text for the person as `message` and as `reason`, for each client reader. */
function refusal(code: string, text: string): ConflictError {
  return new ConflictError(code, { reason: text, message: text });
}

/** The refusal reason of a send that the memory check stopped. */
function memoryRefusal(reason: string): string {
  return `Dispatch did not start Claude: ${reason}. Stop a session or close an app, then send again.`;
}

/**
 * Stop idle chats, the oldest first, until a new process fits under the cap and the memory check passes.
 *
 * @remarks Each chat is stopped one time at most, so a process that does not go cannot loop the check.
 */
async function admitNow(selfId: string): Promise<void> {
  const tried = new Set<string>();
  const candidates = () => liveChats(selfId).filter((c) => !tried.has(c.id));
  const stopOldest = async (refusal: ConflictError): Promise<void> => {
    const victim = oldestIdleChat(candidates());
    if (victim === undefined) throw refusal;
    tried.add(victim);
    await stopChat(victim);
  };
  const { processCap } = chatSettings();
  while (liveChats(selfId).length >= processCap) {
    await stopOldest(refusal("chat-cap-reached", chatCapRefusal(processCap)));
  }
  let check = await chatStreamTools.memoryCheck(false);
  while (!check.ok) {
    await stopOldest(refusal("memory-pressure", memoryRefusal(check.reason)));
    check = await chatStreamTools.memoryCheck(true);
  }
}

/**
 * Make room for a new chat process, one admission at a time.
 *
 * @remarks Two starts at the same time would both count the same free place under the cap.
 */
export function admitChat(selfId: string): Promise<void> {
  const run = admission.then(() => admitNow(selfId));
  admission = run.catch(() => {});
  return run;
}

/**
 * Build the stream launch of a chat on its account, after the admission.
 *
 * @remarks A chat keeps the account it first ran on, because its conversation file is in that account's folder.
 */
async function chatLaunch(
  id: string,
  resumeId: string | undefined,
): Promise<StreamLaunch> {
  const chat = requireChat(id);
  await admitChat(id);
  const account = await chatStreamTools.resolveAccount(
    chat.claudeAccountId ?? getActiveAccountId(),
  );
  await chatStreamTools.prepareAccountDir(account, chat.folder);
  const claudePath = await chatStreamTools.resolveClaude();
  if (claudePath === null) {
    throw refusal("claude-missing", CLAUDE_MISSING);
  }
  void writeChat(id, (c) => {
    c.claudeAccountId = account.id;
  });
  const args = modelChoiceArgs(
    {
      leadingArgs: [],
      claudeArgs: chatClaudeArgs(
        parseClaudeArgs(
          getOrchestrationConfig()?.claudeArgs ?? DEFAULT_CLAUDE_ARGS,
        ),
        chat.permissionMode,
      ),
    },
    chat.modelChoice,
  );
  const base = buildClaudeLaunch({
    claudePath,
    claudeArgs: [
      ...args.claudeArgs,
      "--settings",
      vaultSettingsJson(),
      ...(resumeId === undefined ? [] : ["--resume", resumeId]),
    ],
    leadingArgs: args.leadingArgs,
    settingsPath: "",
    hooks: null,
    configDir: account.configDir,
  });
  return {
    argv: [...base.argv, ...STREAM_ARGS],
    env: streamChildEnv(base.env),
    cwd: chat.folder,
  };
}

const chatStreamPort: StreamOwnerPort = {
  find(id, key) {
    const chat = key === chatKey(id) ? chatRecord(id) : undefined;
    return (
      chat && {
        cost: chat.cost,
        modelChoice: chat.modelChoice,
        claudeSessionId: chat.claudeSessionId,
        terminal: false,
        turnLost: chat.turnLost,
      }
    );
  },
  isStarting: () => false,
  setState(id, _key, state) {
    lastActive.set(id, chatStreamTools.now());
    return writeChat(id, (c) => {
      c.state = state;
      if (state === "working") c.turnLost = false;
    });
  },
  addCost: (id, _key, delta) =>
    writeChat(id, (c) => {
      c.cost += delta;
    }),
  setModelChoice: (id, _key, choice) =>
    writeChat(id, (c) => {
      c.modelChoice = { ...c.modelChoice, ...choice };
    }),
  setClaudeSessionId: (id, _key, claudeSessionId) => {
    firstSends.delete(id);
    return writeChat(id, (c) => {
      c.claudeSessionId = claudeSessionId;
    });
  },
  exited(id, _key, _midTurn, how) {
    const first = firstSends.get(id);
    if (first === undefined) return Promise.resolve();
    firstSends.delete(id);
    console.warn(`[chats] first send failed: Claude ${how}`);
    return keepFailedFirstSend(
      id,
      first.text,
      first.attachments,
      `Claude ${how}`,
    );
  },
  launch: (id, _key, resumeId) => chatLaunch(id, resumeId),
};

/**
 * Drop the stored conversation id when its file is gone, and mark the chat for the notice.
 *
 * @remarks The id must go before the launch: a launch with a resume id counts the cost from the old total.
 */
async function checkResume(chat: ChatRow): Promise<void> {
  if (chat.claudeSessionId === undefined) return;
  if ((await chatTranscriptFile(chat)) !== null) return;
  void writeChat(chat.id, (c) => {
    delete c.claudeSessionId;
    c.resumeLost = true;
  });
}

/**
 * Send one message of the person to a chat, and start its process when none runs.
 *
 * @remarks A send waits for an idle stop of the same chat and then goes, so the person never gets
 * `session-busy` from a stop that Dispatch started. The first message of a new chat, or the retry
 * of a failed one, stays known until Claude reports its session, because a process that exits
 * before that is a failed first send too. A send while a process runs or starts is never a first
 * send, so a second click cannot mark a chat that answers as failed.
 */
export async function sendChatInput(
  id: string,
  text: string,
  uploads: SessionAttachmentUpload[],
  first = false,
): Promise<InputResult> {
  for (let p = stopping.get(id); p; p = stopping.get(id)) await p;
  sending.set(id, (sending.get(id) ?? 0) + 1);
  lastActive.set(id, chatStreamTools.now());
  const key = chatKey(id);
  const noProcess = () => !streamStatus(id, key).alive && !streamLaunching(key);
  let firstCall = false;
  try {
    const chat = requireChat(id);
    firstCall = (first || chat.firstSendFailed !== undefined) && noProcess();
    if (firstCall) firstSends.set(id, { text, attachments: uploads.length });
    if (chat.resumeLost === true) {
      void writeChat(id, (c) => {
        c.resumeLost = false;
      });
    }
    if (!streamStatus(id, key).alive && !streamLaunching(key)) {
      await checkResume(chat);
    }
    const result = await streamSendInput(
      { ownerId: id, sessionId: key, root: chat.folder },
      text,
      uploads,
      () => {
        if (streamStatus(id, key).requests.length > 0) {
          throw new ConflictError("session-state-refused", {
            reason: QUESTION_OPEN,
          });
        }
      },
    );
    void writeChat(id, (c) => {
      c.lastMessageAt = new Date(chatStreamTools.now()).toISOString();
      delete c.firstSendFailed;
    });
    return result;
  } catch (err) {
    if (firstCall && noProcess()) {
      firstSends.delete(id);
      await keepFailedFirstSend(id, text, uploads.length, failReason(err));
    }
    throw err;
  } finally {
    const left = (sending.get(id) ?? 1) - 1;
    if (left > 0) sending.set(id, left);
    else sending.delete(id);
  }
}

/**
 * The reason of a failed send for the person: the typed reason or code, else a fixed text.
 *
 * @remarks A plain error can carry internal detail, so its message is only logged.
 */
function failReason(err: unknown): string {
  console.warn(`[chats] first send failed: ${String(err)}`);
  if (!(err instanceof HttpError)) return "Claude did not start";
  return typeof err.details?.reason === "string"
    ? err.details.reason
    : err.code;
}

/**
 * Keep the first message of a new chat whose send failed, so the chat page shows why and puts the text back.
 *
 * @remarks The record stays, because a chat is never a dead end: the next send starts the process again.
 */
function keepFailedFirstSend(
  id: string,
  text: string,
  attachments: number,
  reason: string,
): Promise<void> {
  const files =
    attachments === 0 ? "" : " Attach the files again before you send.";
  return writeChat(id, (c) => {
    c.firstSendFailed = {
      text,
      notice: `Your message was not sent: ${reason}. Send it again to retry.${files}`,
    };
  });
}

/**
 * The stream view of a chat, with the notice and the kept text of a failed first send, or the resume notice.
 */
export function chatStreamStatus(id: string): StreamStatus {
  const chat = requireChat(id);
  const status = streamStatus(id, chatKey(id));
  const failed = chat.firstSendFailed;
  if (failed !== undefined && !status.alive && !streamLaunching(chatKey(id))) {
    return {
      ...status,
      firstSendFailed: true,
      notice: failed.notice,
      unsent:
        [failed.text, status.unsent]
          .filter((t) => t !== null && t !== "")
          .join("\n\n") || null,
    };
  }
  return status.notice === null && chat.resumeLost === true
    ? { ...status, notice: CHAT_RESUME_LOST_NOTICE }
    : status;
}

/** Answer one open request of a chat. */
export function answerChat(
  id: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<void> {
  requireChat(id);
  return answerStream(id, chatKey(id), requestId, answer);
}

/** Stop the running turn of a chat; false when no turn runs. */
export function interruptChat(id: string): Promise<boolean> {
  requireChat(id);
  return interruptStream(id, chatKey(id));
}

/** The model state of a chat: the live child, else the stored choice. */
export function chatModelState(id: string): SessionModelState {
  const chat = requireChat(id);
  return streamSessionModelState(chatKey(id), {
    model: chat.modelChoice?.model ?? null,
    effort: chat.modelChoice?.effort ?? null,
  });
}

/**
 * Refuse a model choice for a new chat with the check of the model route of a chat.
 *
 * @remarks A new chat has no process, so the offered list is the Settings list, as on the model
 * route of a chat with no process.
 */
export function assertNewChatModel(
  id: string,
  choice: SessionModelChoice,
): void {
  assertOffered(
    streamSessionModelState(chatKey(id), { model: null, effort: null }),
    choice,
  );
}

/** Apply a model or effort choice to a chat, or keep it for the next launch. */
export async function setChatModel(
  id: string,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  for (let p = stopping.get(id); p; p = stopping.get(id)) await p;
  return setOwnerStreamModel(id, chatKey(id), chatModelState(id), choice);
}

/** The transcript key of a chat, or the typed 404. */
export function chatTranscriptKey(id: string): string {
  requireChat(id);
  return chatKey(id);
}

/** One page of the transcript of a chat. */
export function chatTranscriptPage(
  id: string,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  return ownedTranscriptPage(chatTranscriptKey(id), opts);
}

/**
 * Stop each chat process that was idle for the configured minutes, and answer their ids.
 */
export function idleStopTick(now = chatStreamTools.now()): string[] {
  const idleMs = chatSettings().idleStopMinutes * 60_000;
  const ids = idleChatsToStop(liveChats(), now, idleMs);
  for (const id of ids) void stopChat(id);
  return ids;
}

/**
 * Mark the chats whose turn a restart cut: their state goes to idle and the chat shows the turn lost notice.
 */
export function markLostTurns(): Promise<void> {
  const lost = listChatRows().filter(
    (c) => c.state === "working" || ASKING.has(c.state),
  );
  return Promise.all(
    lost.map((row) => {
      records.set(row.id, row);
      return writeChat(row.id, (c) => {
        c.state = "idle";
        c.turnLost = true;
      });
    }),
  ).then(() => {});
}

/**
 * Register the chat stream and transcript owners, mark the lost turns and start the idle stop timer.
 *
 * @returns A function that stops the timer.
 */
export async function startChats(): Promise<() => void> {
  setStreamOwner(PREFIX, chatStreamPort);
  setTranscriptOwner(PREFIX, (key) => {
    const chat = chatRecord(key.slice(PREFIX.length + 1));
    if (!chat) return undefined;
    return {
      live: streamStatus(chat.id, key).alive || streamLaunching(key),
      locate: async () => ({
        path: await chatTranscriptFile(chat),
        sessionId: chat.claudeSessionId ?? null,
        cwd: chat.folder,
      }),
    };
  });
  await markLostTurns();
  const timer = setInterval(() => idleStopTick(), IDLE_TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
