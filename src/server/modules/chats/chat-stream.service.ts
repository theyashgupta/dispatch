import {
  nextRecovery,
  type LimitRecovery,
  type LimitRecoveryUpdate,
} from "../../../shared/limit-recovery.js";
import { recoveryTimers } from "./limit-recovery.service.js";
import type { Delivery } from "../../../shared/chat-queue.js";
import {
  storeFailedFirst,
  deleteQueue,
  knownMessage,
  storing,
  stopCount,
} from "../chat-queue/index.js";
import { limitMoveCandidates } from "../../services/orchestration/account-chain.js";
import { holdStream } from "../../services/orchestration/stream-session.js";
import { forgetChat } from "../../shared/session-activity.js";
import { assertChatWorktreePresent } from "./chat-worktree.service.js";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { withTurnAdmission } from "../updates/index.js";
import {
  type KeptFile,
  keepLastFile,
  writeCodexChatNotice,
  getHistory,
  getProvider,
  lookupProvider,
  modelChoiceArgs,
  chatCommands,
  composerCommands,
} from "../providers/index.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import {
  chatCapRefusal,
  CHAT_IDLE_STOP_MINUTES_DEFAULT,
  CHAT_PROCESS_CAP_DEFAULT,
  CHAT_RESUME_LOST_NOTICE,
  type ChatDetail,
  type ChatSettings,
} from "../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import {
  isSessionEffort,
  type SessionModelChoice,
  type SessionModelResult,
  type SessionModelState,
} from "../../../shared/session-model.js";
import type { TranscriptPage } from "../../../shared/transcript-events.js";
import type {
  InterruptResult,
  StreamAnswer,
  StreamStatus,
} from "../../../shared/stream-session.js";
import {
  DEFAULT_CLAUDE_ARGS,
  type AccountApplyResult,
  type ApplyChoice,
  type SupervisorState,
} from "../../../shared/types.js";
import { CONTINUE_PROMPT } from "../../services/domain/limit-surface.js";
import {
  assertUsableAccount,
  chosenAccountRefusal,
} from "../accounts/index.js";
import { readMemory } from "../../adapters/memory-sampler.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { hasAcceptedTrust } from "../../shared/claude/index.js";
import { parseClaudeArgs } from "../../services/domain/claude-args.js";
import type { PolicyCheck } from "../../services/domain/orchestrator-policy.js";
import {
  getOrchestrationConfig,
  vaultSettingsJson,
} from "../../shared/config/index.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  accountLabel,
  canonicalAccountId,
  getActiveAccountId,
  resolveLaunchAccount,
} from "../../services/orchestration/claude-accounts.js";
import {
  memoryCheck,
  recordSample,
} from "../../services/orchestration/memory-governor.js";
import {
  streamSendInput,
  type InputResult,
} from "../../services/orchestration/session-input.js";
import {
  assertOffered,
  modelNote,
  setModelNote,
  setOwnerStreamModel,
  streamSessionModelState,
  unofferedModelNote,
} from "../../services/orchestration/session-model.js";
import { interruptStreamOwner } from "../interrupt/index.js";
import {
  ownedTranscriptPage,
  setTranscriptOwner,
} from "../../services/orchestration/session-transcript.js";
import {
  answerStream,
  reportResumeFailure,
  setStreamOwner,
  stopStream,
  streamAccountId,
  streamBusy,
  streamLaunching,
  streamStatus,
  type StreamLaunch,
  type StreamOwnerPort,
} from "../../services/orchestration/stream-session.js";
import { configDirOf } from "../../services/orchestration/supervisor-transcript.js";
import {
  deleteChatRow,
  getChatRow,
  listChatRows,
  putChatRow,
  recordChatAccountMove,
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
const BUSY_RECHECK_MS = 1_000;
const ASKING = new Set<SupervisorState>(["needs_input", "permission_prompt"]);
const CLAUDE_MISSING = "Claude Code is not installed or not on PATH";

export function chatKey(id: string): string {
  return `${PREFIX}:${id}`;
}

/** Check the memory floor and the swap ceiling. See docs/adr/chat-admission.md. */
async function chatMemoryCheck(fresh: boolean): Promise<PolicyCheck> {
  if (fresh) {
    const sample = await readMemory().catch(() => null);
    if (sample !== null) recordSample(sample);
  }
  return memoryCheck(DEFAULT_BOARD_KEY);
}

/** True when Claude Code already trusts the folder. See docs/adr/chat-folders.md. */
async function claudeTrusts(
  folder: string,
  accountId = getActiveAccountId(),
): Promise<boolean> {
  const account = await resolveLaunchAccount(accountId).catch(() => null);
  return account !== null && hasAcceptedTrust(folder, account.configDir);
}

export const chatStreamTools = {
  sendInput: streamSendInput,
  setTimer(task: () => Promise<void>, delay: number) {
    const timer = setTimeout(() => void task(), delay);
    timer.unref();
    return () => clearTimeout(timer);
  },
  candidates: limitMoveCandidates,
  lookupProvider,
  resolveClaude: () => resolveBinaryPath("claude"),
  resolveAccount: resolveLaunchAccount,
  claudeTrusts,
  prepareAccountDir: (
    account: Awaited<ReturnType<typeof resolveLaunchAccount>>,
    cwd: string,
    providerId: string,
  ) => getProvider(providerId).prepareAccount(account, cwd),
  memoryCheck: chatMemoryCheck,
  stopStream,
  now: () => Date.now(),
};

const records = new Map<string, ChatRow>();
const lastActive = new Map<string, number>();
const sending = new Map<string, number>();
const stopping = new Map<string, Promise<void>>();
const deleted = new Set<string>();
const moves = new Map<string, Promise<unknown>>();
const limited = new Set<string>();
const continuations = new Map<string, LimitRecovery>();
const resets = recoveryTimers({
  now: () => chatStreamTools.now(),
  setTimer: (task, delay) => chatStreamTools.setTimer(task, delay),
  resume: (id, resetAt) =>
    serialMove(id, () => resumeLimitedChat(id, resetAt)).catch(
      (err: unknown) => {
        const code =
          err instanceof Error && "code" in err && typeof err.code === "string"
            ? err.code
            : "unknown";
        if (chatRecord(id)?.state === "usage_limit_wait")
          reportResumeFailure(chatKey(id), code);
      },
    ),
});
let admission: Promise<unknown> = Promise.resolve();

const TURN_END = new Set<SupervisorState>([
  "idle",
  "api_error",
  "usage_limit_wait",
]);

export function chatSettings(): ChatSettings {
  const config = getOrchestrationConfig();
  return {
    idleStopMinutes:
      config?.chatIdleStopMinutes ?? CHAT_IDLE_STOP_MINUTES_DEFAULT,
    processCap: config?.chatProcessCap ?? CHAT_PROCESS_CAP_DEFAULT,
  };
}

/** The record of a chat, from memory after the first read. See docs/adr/chat-records.md. */
export function chatRecord(id: string): ChatRow | undefined {
  if (deleted.has(id)) return undefined;
  const cached = records.get(id);
  if (cached) return cached;
  const row = getChatRow(id);
  if (row) records.set(id, row);
  return row;
}

export function requireChat(id: string): ChatRow {
  const chat = chatRecord(id);
  if (!chat) throw new NotFoundError("unknown-chat");
  return chat;
}

/** Change the record in memory now. See docs/adr/chat-records.md. */
function writeChat(id: string, change: (chat: ChatRow) => void): Promise<void> {
  const removing = deleted.has(id);
  const chat = removing ? records.get(id) : chatRecord(id);
  if (!chat) return Promise.resolve();
  change(chat);
  chat.updatedAt = new Date(chatStreamTools.now()).toISOString();
  return removing ? Promise.resolve() : putChatRow({ ...chat });
}

/** Change a chat record that the person edits. See docs/adr/chat-records.md. */
export async function changeChat(
  id: string,
  change: (chat: ChatRow) => void,
): Promise<void> {
  requireChat(id);
  await writeChat(id, change);
}

/** Stop the process of a chat. See docs/adr/chat-records.md. */
export async function removeChat(
  id: string,
  afterStop?: () => Promise<void>,
): Promise<ChatRow> {
  const chat = { ...requireChat(id) };
  const key = chatKey(id);
  deleted.add(id);
  resets.cancel(id);
  continuations.delete(id);
  try {
    await stopChat(id);
    if (streamStatus(id, key).alive || streamLaunching(key)) {
      throw new InternalError("chat-delete-failed");
    }
    const provider = lookupProvider(sessionProvider(chat));
    try {
      await provider.stop?.(key);
    } catch {
      console.warn("[chats] provider stop failed");
    }
    if (afterStop) await afterStop();
    const thread = agentSessionId(records.get(id) ?? chat);
    if (thread) provider.record?.delete(thread);
    if (await chatIntroFile(chat)) provider.record?.delete(id);
    await deleteChatRow(id);
  } catch (err) {
    deleted.delete(id);
    resets.schedule(id, chatRecord(id)?.limitRecovery);
    await writeChat(id, () => {}).catch((writeErr: unknown) => {
      console.warn(`[chats] kept record write failed: ${String(writeErr)}`);
    });
    throw err;
  }
  forgetChat(key);
  deleteQueue(key);
  records.delete(id);
  shownFiles.delete(id);
  lastActive.delete(id);
  limited.delete(id);
  return chat;
}

const shownFiles = new Map<string, KeptFile>();

export function chatTranscriptFile(
  chat: Pick<
    ChatRow,
    "provider" | "claudeAccountId" | "claudeSessionId" | "folder"
  >,
): Promise<string | null> {
  const claudeSessionId = agentSessionId(chat);
  if (claudeSessionId === undefined) return Promise.resolve(null);
  return getHistory(sessionProvider(chat)).resolvePath({
    configDir: sessionProvider(chat) === "codex" ? "" : configDirOf(chat),
    cwd: chat.folder,
    claudeSessionId,
    exact: true,
  });
}

/** The opening notice belongs to the chat even before Codex assigns a thread id. */
function chatIntroFile(chat: ChatRow): Promise<string | null> {
  return chat.provider === "codex"
    ? chatTranscriptFile({ ...chat, claudeSessionId: chat.id })
    : Promise.resolve(null);
}

export async function insertChat(row: ChatRow, notice?: string): Promise<void> {
  if (notice) writeCodexChatNotice(row.id, notice);
  try {
    await putChatRow({ ...row });
  } catch (error) {
    if (notice) lookupProvider("codex").record?.delete(row.id);
    throw error;
  }
  records.set(row.id, row);
}

/** The chats that have a process or a process that starts. See docs/adr/chat-admission.md. */
function liveChats(exclude?: string): LiveChat[] {
  const live: LiveChat[] = [];
  for (const id of records.keys()) {
    if (id === exclude) continue;
    const key = chatKey(id);
    const status = streamStatus(id, key);
    if (!status.alive && !streamLaunching(key)) continue;
    live.push({
      id,
      busy: streamBusy(key) || status.queued > 0 || (sending.get(id) ?? 0) > 0,
      idleSince: lastActive.get(id) ?? 0,
    });
  }
  return live;
}

/** Stop the process of a chat with no notice. A second call joins the stop that runs. */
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

function memoryRefusal(reason: string, provider: string): string {
  return `Dispatch did not start ${lookupProvider(provider).label}: ${reason}. Stop a session or close an app, then send again.`;
}

/** Stop idle chats, the oldest first. See docs/adr/chat-admission.md. */
async function admitNow(selfId: string, provider: string): Promise<void> {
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
    await stopOldest(
      refusal("memory-pressure", memoryRefusal(check.reason, provider)),
    );
    check = await chatStreamTools.memoryCheck(true);
  }
}

/** Make room for a new chat process. See docs/adr/chat-admission.md. */
export function admitChat(selfId: string, provider: string): Promise<void> {
  const run = admission.then(() => admitNow(selfId, provider));
  admission = run.catch(() => {});
  return run;
}

function chatBusy(id: string, ownSends = 0): boolean {
  const key = chatKey(id);
  return (
    streamBusy(key) ||
    streamStatus(id, key).queued > 0 ||
    (sending.get(id) ?? 0) > ownSends
  );
}

export async function setChatRecovery(
  id: string,
  update: LimitRecoveryUpdate,
): Promise<void> {
  const chat = requireChat(id);
  if (streamStatus(id, chatKey(id)).requests.length)
    throw refusal(
      "chat-request-pending",
      "A request is pending. Answer it before changing auto-resume.",
    );
  if (chat.state !== "usage_limit_wait")
    throw refusal(
      "chat-not-limited",
      "This chat is no longer waiting for a reset. Check the latest messages.",
    );
  const previous = chat.limitRecovery;
  if (!previous || previous.resetAt !== update.resetAt)
    throw refusal(
      "chat-reset-changed",
      "The reset time changed. Refresh the chat and try again.",
    );
  if (continuations.get(id)?.resetAt === update.resetAt) {
    if (update.autoResume) return;
    continuations.delete(id);
  }
  if (previous.autoResume === update.autoResume) return;
  const next = { ...previous, autoResume: update.autoResume };
  resets.cancel(id);
  try {
    await writeChat(id, (c) => {
      c.limitRecovery = next;
    });
  } catch (err) {
    if (chat.limitRecovery === next) {
      chat.limitRecovery = previous;
      resets.schedule(id, previous);
    }
    throw err;
  }
  if (chatRecord(id)?.limitRecovery === next) resets.schedule(id, next);
}

/**
 * A waiting message can still fail at launch, so defer the wake until its turn starts or the queue clears.
 *
 * @remarks Adapted from T3 Code limitRecoveryCommand. The same queue as an account move lets only one sender act on the limit.
 */
async function resumeLimitedChat(id: string, resetAt: string) {
  const chat = chatRecord(id);
  const recovery = chat?.limitRecovery;
  if (
    !chat ||
    chat.state !== "usage_limit_wait" ||
    !recovery?.autoResume ||
    recovery.resetAt !== resetAt ||
    Date.parse(resetAt) > chatStreamTools.now()
  )
    return;
  if (chatBusy(id)) {
    resets.schedule(id, recovery, BUSY_RECHECK_MS);
    return;
  }
  try {
    await sendChatInput(id, CONTINUE_PROMPT, [], false, {
      continuation: true,
      recovery,
    });
  } catch (err) {
    if (continuations.get(id) === recovery) continuations.delete(id);
    if (chatRecord(id)?.limitRecovery !== recovery) return;
    if (
      err instanceof ConflictError &&
      err.code === "chat-recovery-cancelled"
    ) {
      resets.schedule(id, recovery, BUSY_RECHECK_MS);
      return;
    }
    await writeChat(id, (c) => {
      c.limitRecovery = { ...recovery, autoResume: false };
    });
    throw err;
  }
}

function effectiveAccount(chat: ChatRow): string {
  return (
    streamAccountId(chatKey(chat.id)) ??
    canonicalAccountId(chat.pickedAccountId ?? getActiveAccountId())
  );
}

export function chatAccountView(
  chat: ChatRow,
): Pick<
  ChatDetail,
  "claudeAccountId" | "pendingClaudeAccountId" | "accountPinned"
> {
  if (sessionProvider(chat) === "codex") return {};
  return {
    claudeAccountId: effectiveAccount(chat),
    ...(chat.pendingClaudeAccountId === undefined
      ? {}
      : { pendingClaudeAccountId: chat.pendingClaudeAccountId }),
    accountPinned: chat.pickedAccountId !== undefined,
  };
}

function serialMove<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const run = (moves.get(id) ?? Promise.resolve()).then(fn);
  const settled = run.catch(() => undefined);
  moves.set(id, settled);
  void settled.then(() => {
    if (moves.get(id) === settled) moves.delete(id);
  });
  return run;
}

/** Pin a chat to an account and clear its queued pick. See docs/adr/chat-account-switch.md. */
function writePick(id: string, accountId: string, name: string): Promise<void> {
  return writeChat(id, (c) => {
    c.pickedAccountId = accountId;
    delete c.pendingClaudeAccountId;
    const note = unofferedModelNote(
      c.modelChoice?.model,
      accountId,
      name,
      undefined,
      sessionProvider(c),
    );
    setModelNote(chatKey(id), note);
    if (note !== undefined && c.modelChoice) {
      c.modelChoice = { ...c.modelChoice };
      delete c.modelChoice.model;
    }
  });
}

/** Pin an idle chat to an account and stop its child. See docs/adr/chat-account-switch.md. */
async function moveNow(id: string, accountId: string, name: string) {
  const resume = limited.has(id) && streamStatus(id, chatKey(id)).alive;
  const written = writePick(id, accountId, name);
  const stopped = stopChat(id);
  await Promise.all([written, stopped]);
  const live = streamAccountId(chatKey(id));
  if (live !== undefined && live !== canonicalAccountId(accountId)) {
    throw new InternalError("chat-move-stop-failed");
  }
  if (resume) {
    await sendChatInput(id, CONTINUE_PROMPT, [], false, {
      continuation: true,
    }).catch((err: unknown) => {
      console.warn(`[chats] continue after a move failed: ${String(err)}`);
    });
  }
}

export type ChatMoveOutcome = "moved" | "queued" | "same";

/** Pin a chat to the account the person picked. See docs/adr/chat-account-switch.md. */
export function moveChatAccount(
  id: string,
  accountId: string,
): Promise<ChatMoveOutcome> {
  if (sessionProvider(requireChat(id)) === "codex")
    return Promise.reject(new ValidationError("invalid-account"));
  return serialMove(id, async () => {
    await assertUsableAccount(accountId);
    const target = canonicalAccountId(accountId);
    const name = await accountLabel(target);
    const chat = requireChat(id);
    if (target === effectiveAccount(chat)) {
      await writePick(id, target, name);
      return "same";
    }
    if (chatBusy(id)) {
      await writeChat(id, (c) => {
        c.pendingClaudeAccountId = target;
      });
      return "queued";
    }
    await moveNow(id, target, name);
    return "moved";
  });
}

function applyQueuedPick(id: string): Promise<void> {
  return serialMove(id, async () => {
    const chat = chatRecord(id);
    if (!chat || sessionProvider(chat) === "codex") return;
    const pending = chat.pendingClaudeAccountId;
    if (pending === undefined || chatBusy(id)) return;
    if ((await chosenAccountRefusal(pending)) !== null) {
      await writeChat(id, (c) => {
        delete c.pendingClaudeAccountId;
      });
      return;
    }
    const name = await accountLabel(pending);
    if (chatBusy(id) || chatRecord(id)?.pendingClaudeAccountId !== pending) {
      return;
    }
    await moveNow(id, pending, name);
  });
}

/** Apply a queued pick before a launch, so the pick survives a restart and a child that exited on its own. */
async function applyPendingAtLaunch(id: string): Promise<void> {
  const pending = chatRecord(id)?.pendingClaudeAccountId;
  if (pending === undefined) return;
  if ((await chosenAccountRefusal(pending)) !== null) {
    await writeChat(id, (c) => {
      delete c.pendingClaudeAccountId;
    });
    return;
  }
  await writePick(id, pending, await accountLabel(pending));
}

/** Apply a header account switch to the chats with a pick. See docs/adr/chat-account-switch.md. */
export async function applyChatAccountChoice(
  choice: ApplyChoice,
  targetId: string,
): Promise<AccountApplyResult> {
  const target = canonicalAccountId(targetId);
  const result: AccountApplyResult = { moved: [], queued: [], skipped: [] };
  const name = await accountLabel(target);
  for (const row of listChatRows()) {
    const chat = chatRecord(row.id);
    if (!chat || sessionProvider(chat) === "codex") continue;
    const pending = chat.pendingClaudeAccountId;
    if (pending !== undefined && canonicalAccountId(pending) !== target) {
      await writeChat(chat.id, (c) => {
        delete c.pendingClaudeAccountId;
      });
    }
    if (
      choice === "none" ||
      chat.pickedAccountId === undefined ||
      canonicalAccountId(chat.pickedAccountId) === target
    ) {
      continue;
    }
    const ref = { cardId: chat.id, sessionId: chatKey(chat.id) };
    try {
      const outcome = await serialMove(chat.id, async () => {
        if (!chatRecord(chat.id)) return "none";
        if (chatBusy(chat.id)) {
          if (choice !== "all") return "busy";
          await writeChat(chat.id, (c) => {
            c.pendingClaudeAccountId = target;
          });
          return "queued";
        }
        await moveNow(chat.id, target, name);
        return "moved";
      });
      if (outcome === "moved") result.moved.push(ref);
      else if (outcome === "queued") result.queued.push(ref);
      else if (outcome === "busy") {
        result.skipped.push({ ...ref, reason: "busy" });
      }
    } catch (err) {
      console.warn(`[chats] account switch failed: ${String(err)}`);
      result.skipped.push({ ...ref, reason: "error" });
    }
  }
  const { moved, queued } = result;
  if (moved.length + queued.length > 0) {
    const parts = [
      moved.length > 0 ? `${moved.length} chats moved to ${name}` : "",
      queued.length > 0 ? `${queued.length} chats queued for ${name}` : "",
    ].filter(Boolean);
    await recordChatAccountMove(`${parts.join(", ")}, header switch`).catch(
      () => undefined,
    );
  }
  return result;
}

/** Build the stream launch of a chat on its account. See docs/adr/chat-account-switch.md. */
async function chatLaunch(
  id: string,
  resumeId: string | undefined,
): Promise<StreamLaunch> {
  const providerId = sessionProvider(requireChat(id));
  if (providerId === "codex") {
    const provider = lookupProvider(providerId);
    const { state } = await provider.detect();
    if (state !== "ready")
      throw refusal(
        "provider-not-ready",
        `${provider.label} is not ready (${state}).`,
      );
    await admitChat(id, providerId);
    return { argv: [], env: {}, cwd: requireChat(id).folder };
  }
  await admitChat(id, providerId);
  await applyPendingAtLaunch(id);
  const chat = requireChat(id);
  if (chat.pickedAccountId !== undefined) {
    await assertUsableAccount(chat.pickedAccountId, true);
  }
  const account = await chatStreamTools.resolveAccount(
    chat.pickedAccountId ?? getActiveAccountId(),
  );
  await chatStreamTools.prepareAccountDir(
    account,
    chat.folder,
    sessionProvider(chat),
  );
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
  const provider = getProvider(sessionProvider(chat));
  const base = provider.tuiCommand({
    claudePath,
    claudeArgs: [
      ...args.claudeArgs,
      "--settings",
      vaultSettingsJson(),
      ...(resumeId !== undefined ? provider.resume(resumeId) : []),
    ],
    leadingArgs: args.leadingArgs,
    settingsPath: "",
    hooks: null,
    configDir: account.configDir,
  });
  return {
    argv: [...base.argv, ...provider.streamArgs],
    env: provider.streamEnv(base.env),
    cwd: chat.folder,
    accountId: canonicalAccountId(account.id),
  };
}

const chatStreamPort: StreamOwnerPort = {
  limitRecovery: {
    pending: (id) => continuations.has(id),
    advance(id) {
      continuations.delete(id);
    },
  },
  async prepareQueue(id) {
    const chat = requireChat(id);
    if (chat.worktree) await assertChatWorktreePresent(chat);
    if (!streamStatus(id, chatKey(id)).alive && !streamLaunching(chatKey(id)))
      await checkResume(chat);
  },
  commandRoot: (id) => requireChat(id).folder,
  find(id, key) {
    const chat = key === chatKey(id) ? chatRecord(id) : undefined;
    return (
      chat && {
        provider: sessionProvider(chat),
        cost: chat.cost,
        contextMax: chat.contextMax,
        modelChoice: chat.modelChoice,
        claudeSessionId: agentSessionId(chat),
        terminal: false,
        turnLost: chat.turnLost,
      }
    );
  },
  isStarting: () => false,
  setState(id, _key, state, interrupted, turn) {
    const turnEnded = TURN_END.has(state);
    if (state === "usage_limit_wait") limited.add(id);
    else limited.delete(id);
    const wasLimited = chatRecord(id)?.state === "usage_limit_wait";
    if (turn?.exited && wasLimited && !interrupted) {
      if (!turn.running) return Promise.resolve();
      state = "usage_limit_wait";
    }
    const running = turn?.running && !turn.exited;
    const keepEffort = turn?.effort && wasLimited;
    if (keepEffort) state = "usage_limit_wait";
    const prior = continuations.get(id);
    const failed =
      turn?.undelivered && state === "api_error" ? prior : undefined;
    if (failed) state = "usage_limit_wait";
    lastActive.set(id, chatStreamTools.now());
    const written = writeChat(id, (c) => {
      if (keepEffort) {
        const recovery = c.limitRecovery;
        if (
          !running &&
          recovery?.autoResume &&
          Date.parse(recovery.resetAt) <= chatStreamTools.now()
        )
          resets.schedule(id, recovery);
      } else if (state === "usage_limit_wait") {
        const resetAt = turn?.resetAt;
        if (!running || !prior) {
          if (!running) continuations.delete(id);
          const current = c.limitRecovery;
          const next = failed
            ? { ...failed, autoResume: false }
            : !prior && current && current.resetAt === resetAt
              ? current
              : nextRecovery(resetAt, chatStreamTools.now(), prior);
          if (next) c.limitRecovery = next;
          else delete c.limitRecovery;
          if (!running) resets.schedule(id, next);
        }
      } else {
        if (state === "idle" || state === "api_error") continuations.delete(id);
        resets.cancel(id);
        delete c.limitRecovery;
      }
      c.state = state;
      if (state === "working") c.turnLost = false;
    });
    if (turnEnded && chatRecord(id)?.pendingClaudeAccountId !== undefined) {
      void applyQueuedPick(id).catch((err: unknown) => {
        console.warn(`[chats] queued account change failed: ${String(err)}`);
      });
    }
    return written;
  },
  setContextMax: (id, _key, contextMax) =>
    writeChat(id, (c) => {
      c.contextMax = contextMax;
    }),
  addCost: (id, _key, delta, contextMax) =>
    writeChat(id, (c) => {
      c.cost += delta;
      if (contextMax !== undefined) c.contextMax = contextMax;
    }),
  setModelChoice: (id, _key, choice) =>
    writeChat(id, (c) => {
      c.modelChoice = { ...c.modelChoice, ...choice };
    }),
  setClaudeSessionId: (id, _key, claudeSessionId) => {
    return writeChat(id, (c) => {
      c.claudeSessionId = claudeSessionId;
    });
  },
  launch: (id, _key, resumeId) => chatLaunch(id, resumeId),
};

/**
 * Drop the stored conversation id when its file is gone, and mark the chat for the notice.
 *
 * @remarks The id must go before the launch: a launch with a resume id counts the cost from the old total.
 */
async function checkResume(chat: ChatRow): Promise<void> {
  if (sessionProvider(chat) === "codex") return;
  getProvider(sessionProvider(chat));
  if (agentSessionId(chat) === undefined) return;
  if ((await chatTranscriptFile(chat)) !== null) return;
  void writeChat(chat.id, (c) => {
    delete c.claudeSessionId;
    c.resumeLost = true;
  });
}

/** Send one message of the person to a chat. See docs/adr/chat-first-send.md. */
export function sendChatInput(
  id: string,
  text: string,
  uploads: SessionAttachmentUpload[],
  first = false,
  options: {
    id?: string;
    continuation?: boolean;
    recovery?: LimitRecovery;
    arrival?: number;
    delivery?: Delivery;
  } = {},
): Promise<InputResult> {
  if (first) options = { ...options, id };
  const arrival = options.arrival ?? stopCount();
  if (options.id) {
    const known = knownMessage(options.id, chatKey(id));
    if (known) return Promise.resolve(known);
  }
  const key = options.id;
  if (key && storing.has(key)) throw new ConflictError("still-storing");
  if (key) storing.add(key);
  return withTurnAdmission(() =>
    sendAdmitted(id, text, uploads, { ...options, arrival }),
  ).finally(() => {
    if (key) storing.delete(key);
  });
}

async function sendAdmitted(
  id: string,
  text: string,
  uploads: SessionAttachmentUpload[],
  options: {
    id?: string;
    continuation?: boolean;
    recovery?: LimitRecovery;
    arrival: number;
    delivery?: Delivery;
  },
): Promise<InputResult> {
  for (let p = stopping.get(id); p; p = stopping.get(id)) await p;
  sending.set(id, (sending.get(id) ?? 0) + 1);
  lastActive.set(id, chatStreamTools.now());
  const key = chatKey(id);
  try {
    const chat = requireChat(id);
    if (chat.worktree) await assertChatWorktreePresent(chat);
    if (chat.resumeLost === true) {
      void writeChat(id, (c) => {
        c.resumeLost = false;
      });
    }
    if (!streamStatus(id, key).alive && !streamLaunching(key)) {
      await checkResume(chat);
    }
    const recovery = options.recovery;
    const checkRecovery = () => {
      if (
        chatRecord(id)?.limitRecovery !== recovery ||
        chat.state !== "usage_limit_wait" ||
        chatBusy(id, 1)
      )
        throw new ConflictError("chat-recovery-cancelled");
    };
    const result = await chatStreamTools.sendInput(
      {
        ownerId: id,
        sessionId: key,
        provider: sessionProvider(chat),
        root: chat.folder,
      },
      text,
      uploads,
      () => {
        if (recovery) {
          checkRecovery();
          continuations.set(id, recovery);
        }
        if (streamStatus(id, key).requests.length > 0) {
          throw new ConflictError("session-state-refused", {
            reason: `${lookupProvider(sessionProvider(chat)).label} asked a question. Answer it first.`,
          });
        }
      },
      recovery ? { ...options, beforeDelivery: checkRecovery } : options,
    );
    void writeChat(id, (c) => {
      c.lastMessageAt = new Date(chatStreamTools.now()).toISOString();
    });
    return result;
  } finally {
    const left = (sending.get(id) ?? 1) - 1;
    if (left > 0) sending.set(id, left);
    else sending.delete(id);
  }
}

export function chatStreamStatus(id: string): StreamStatus {
  const chat = requireChat(id);
  const status = streamStatus(id, chatKey(id));
  return status.notice === null && chat.resumeLost === true
    ? { ...status, notice: CHAT_RESUME_LOST_NOTICE }
    : status;
}

export function answerChat(
  id: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<void> {
  requireChat(id);
  return answerStream(id, chatKey(id), requestId, answer);
}

export async function interruptChat(
  id: string,
  holdId?: string,
): Promise<InterruptResult> {
  const chat = requireChat(id);
  resets.cancel(id);
  const current = chat.limitRecovery;
  const pendingDelivery =
    current !== undefined && continuations.get(id) === current;
  continuations.delete(id);
  if (current?.autoResume) {
    await writeChat(id, (c) => {
      c.limitRecovery = { ...current, autoResume: false };
    }).catch(() => console.warn("[chats] Could not save the cancelled reset."));
  }
  if (holdId) return holdStream(id, chatKey(id), holdId);
  if (pendingDelivery) return { stopped: false, restoreText: null };
  return interruptStreamOwner({
    ownerId: id,
    sessionId: chatKey(id),
    transcriptKey: chatKey(id),
  });
}

export function chatModelState(
  id: string,
): SessionModelState | Promise<SessionModelState> {
  const provider = sessionProvider(requireChat(id));
  return provider === "codex"
    ? lookupProvider(provider)
        .models()
        .then((options) => modelState(id, options))
    : modelState(id);
}

function modelState(
  id: string,
  options?: SessionModelState["options"],
): SessionModelState {
  const chat = requireChat(id);
  const note = modelNote(chatKey(id));
  return {
    ...streamSessionModelState(
      chatKey(id),
      {
        model: chat.modelChoice?.model ?? null,
        effort: chat.modelChoice?.effort ?? null,
      },
      options,
      sessionProvider(chat),
    ),
    ...(note === undefined ? {} : { note }),
  };
}

export async function assertNewChatModel(
  id: string,
  choice: SessionModelChoice,
  provider: string,
): Promise<void> {
  const options =
    provider === "codex" ? await lookupProvider(provider).models() : undefined;
  const state = streamSessionModelState(
    chatKey(id),
    { model: null, effort: null },
    options,
    provider,
  );
  assertOffered(state, choice);
  assertChatEffort(provider, state, choice);
}

function assertChatEffort(
  provider: string,
  state: SessionModelState,
  choice: SessionModelChoice,
) {
  if (choice.effort === undefined) return;
  const model = choice.model ?? state.model;
  const valid =
    provider === "codex"
      ? state.options
          .find((option) => option.value === model)
          ?.efforts.includes(choice.effort)
      : isSessionEffort(choice.effort);
  if (!valid) throw new ValidationError("invalid-effort");
}

export async function setChatModel(
  id: string,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  for (let p = stopping.get(id); p; p = stopping.get(id)) await p;
  const state = await chatModelState(id);
  const provider = sessionProvider(requireChat(id));
  assertOffered(state, choice);
  assertChatEffort(provider, state, choice);
  if (
    provider === "codex" &&
    choice.model !== state.model &&
    choice.effort === undefined
  )
    choice = { ...choice, effort: undefined };
  return setOwnerStreamModel(id, chatKey(id), state, choice);
}

export function chatTranscriptKey(id: string): string {
  requireChat(id);
  return chatKey(id);
}

export function chatTranscriptPage(
  id: string,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  return ownedTranscriptPage(chatTranscriptKey(id), opts);
}

export function idleStopTick(now = chatStreamTools.now()): string[] {
  const idleMs = chatSettings().idleStopMinutes * 60_000;
  const ids = idleChatsToStop(liveChats(), now, idleMs);
  for (const id of ids) void stopChat(id);
  return ids;
}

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

export async function startChats(): Promise<() => void> {
  setStreamOwner(PREFIX, chatStreamPort);
  setTranscriptOwner(PREFIX, (key) => {
    const chat = chatRecord(key.slice(PREFIX.length + 1));
    if (!chat) return undefined;
    return {
      provider: sessionProvider(chat),
      live: streamStatus(chat.id, key).alive || streamLaunching(key),
      locate: async () => {
        const intro = await chatIntroFile(chat);
        const file = await chatTranscriptFile(chat);
        return {
          contextMax: chat.contextMax,
          ...keepLastFile(
            shownFiles,
            chat.id,
            file ?? intro,
            agentSessionId(chat) ?? null,
          ),
          intro: file ? intro : null,
          cwd: chat.folder,
        };
      },
    };
  });
  await markLostTurns();
  for (const { id, firstSendFailed, state, limitRecovery } of listChatRows()) {
    if (state === "usage_limit_wait") resets.schedule(id, limitRecovery);
    if (!firstSendFailed) continue;
    if (firstSendFailed.text.trim()) {
      storeFailedFirst(id, chatKey(id), firstSendFailed.text);
      continue;
    }
    console.warn("[chats] No files were saved for a failed first message.");
    await writeChat(id, (chat) => {
      delete chat.firstSendFailed;
    });
  }
  const timer = setInterval(() => {
    resets.check();
    idleStopTick();
  }, IDLE_TICK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    resets.close();
  };
}

export async function chatCommandList(id: string) {
  const chat = requireChat(id);
  return composerCommands(
    chat,
    sessionProvider(chat) === "codex" ? [] : await chatCommands(chat.folder),
  );
}
