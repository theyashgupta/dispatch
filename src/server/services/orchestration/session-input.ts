import type { Delivery } from "../../../shared/chat-queue.js";
import { hash, randomUUID } from "node:crypto";
import {
  enqueueMessage,
  stopCount,
  setQueueValidator,
  knownMessage,
  type QueueState,
} from "../../modules/chat-queue/index.js";
import { sessionProvider } from "../../../shared/active-session.js";
import {
  backgroundTurn,
  withTurnAdmission,
} from "../../modules/updates/index.js";
import type { Card, Session } from "../../../shared/types.js";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_ATTACHMENT_NAME_MAX,
  SESSION_ATTACHMENTS_MAX,
  SESSION_ATTACHMENTS_TOTAL_BYTES,
  sniffAttachment,
  type SessionAttachmentUpload,
  type SniffedType,
} from "../../../shared/session-attachments.js";
import {
  resolveCommand,
  TERMINAL_ONLY_REASON,
} from "../../../shared/chat-commands.js";
import {
  KEYLESS_STATES,
  MODE_CHARACTERS,
} from "../../../shared/session-input-rules.js";
import { questionOpen, permissionHeld } from "../../modules/questions/index.js";
import {
  NO_SESSION_PROVIDER_ID,
  getProvider,
  chatCommands,
} from "../../modules/providers/index.js";
import { isStreamCard } from "../../../shared/stream-session.js";
import { saveUploads, UploadsRefusedError } from "../infra/session-uploads.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import type {
  UserContent,
  UserContentBlock,
} from "../../modules/providers/index.js";
import {
  sendLine,
  type sendConfirmed,
  type SendReason,
  type SendResult,
} from "./supervisor-send.js";
import { boardRepository } from "../../store/board-repository.js";
import { currentTranscriptPath } from "./session-transcript.js";
import { rootOf } from "./supervisor-record.js";
import { queueTextTarget, sendStream, streamStatus } from "./stream-session.js";

export type InputResult = SendResult | "queued" | QueueState;

export type AttachmentRule = "count" | "encoding" | "size" | "total" | "type";

interface Attachment {
  name: string;
  bytes: Buffer;
  type: SniffedType;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MIB = 1024 * 1024;

export const sessionTools: {
  send: typeof sendConfirmed;
  sendStream: typeof sendStream;
  streamStatus: typeof streamStatus;
} = {
  send: async (...args) => {
    const { reason, result } = await sendLine(...args);
    if (
      reason &&
      reason !== "dialog opened" &&
      reason !== "held in prompt box" &&
      reason !== "not in transcript"
    )
      refuseInput(reason);
    return result;
  },
  sendStream,
  streamStatus,
};

function refuseInput(reason: SendReason): never {
  const messages: Partial<Record<SendReason, string>> = {
    "permission dialog":
      "Answer the permission question first, in the panel or in the terminal",
    draft: "Send or clear the draft in the terminal first.",
  };
  throw new ConflictError("session-state-refused", {
    reason: messages[reason] ?? reason,
  });
}

function liveSession(card: Card): Session {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  const live =
    session?.runtime === "stream"
      ? card.sessionLost !== true
      : !!session?.tmuxSession;
  if (!session || !live) throw new ConflictError("no-live-session");
  return session;
}

/**
 * Throw the typed 409 when a stream session cannot take a message now.
 *
 * @remarks An open approval or question must be answered through its own card, and an open
 * terminal owns the conversation until the chat takes it back.
 */
function assertStreamAccepts(card: Card, session: Session): void {
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  if (session.tmuxSession) {
    throw new ConflictError("session-state-refused", {
      reason: "the session is open in a terminal",
    });
  }
  if (
    (session.state === "permission_prompt" ||
      session.state === "needs_input") &&
    sessionTools.streamStatus(card.id, session.id).requests.length > 0
  ) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/** Throw the typed 409 when the card is paused, a question is held, or the pane shows a dialog or a shell that a key must never reach. */
export function assertKeysAllowed(
  card: Card,
  session: Session,
  stop?: { permissionDialog: boolean },
): void {
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  if (!stop && (permissionHeld(session.id) || questionOpen(session.id))) {
    throw new ConflictError("session-state-refused", {
      reason: "a question waits for an answer",
    });
  }
  if (
    session.state !== undefined &&
    KEYLESS_STATES.has(session.state) &&
    !(stop?.permissionDialog && session.state === "permission_prompt")
  ) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/**
 * Throw the typed 400 when a text cannot be typed as one line of input.
 *
 * @remarks
 * Claude Code reads a first `!`, `#`, `&` or `@` as an input mode (a shell command, a memory write),
 * so such a text is refused before the send. A first `/` is a command: it passes only when the list
 * of `cwd` names it and the web does not run it as a client action, because the CLI sends an unknown
 * command to the model as plain text. The check runs on the line that is typed, so a leading control
 * character cannot hide the mode key.
 */
async function assertTypable(
  text: string,
  cwd: string,
  runtime: "stream" | "tmux",
  providerId: string,
): Promise<void> {
  if (providerId === "codex") {
    if (!text.trim()) throw new ValidationError("invalid-text");
    return;
  }
  const line = getProvider(providerId).pane.typedLine(text);
  if (line === "") {
    throw new ValidationError("invalid-text", {
      reason: "text is empty after control characters are removed",
    });
  }
  if (line.startsWith("/")) {
    const resolved = resolveCommand(
      line,
      await chatCommands(cwd, undefined, runtime),
    );
    if (
      resolved.kind === "unsupported" ||
      (resolved.kind === "run" && resolved.item.run === "client")
    ) {
      throw new ValidationError("command-unsupported", {
        reason: TERMINAL_ONLY_REASON,
        message: TERMINAL_ONLY_REASON,
      });
    }
    return;
  }
  if (MODE_CHARACTERS.has(line.charAt(0))) {
    throw new ValidationError("invalid-text", {
      reason: "text starts with a mode character",
    });
  }
}

function refuseAttachment(
  rule: AttachmentRule,
  reason: string,
  file?: string,
): never {
  throw new ValidationError("invalid-attachment", {
    rule,
    reason,
    ...(file === undefined ? {} : { file }),
  });
}

/**
 * Decode and type the uploaded attachments, or throw `invalid-attachment` for the first broken rule.
 *
 * @remarks The base64 length is checked before decoding, so an oversize file is never decoded. The
 * type comes from the bytes only.
 */
export function decodeAttachments(
  uploads: SessionAttachmentUpload[],
): Attachment[] {
  if (uploads.length > SESSION_ATTACHMENTS_MAX) {
    refuseAttachment(
      "count",
      `${String(uploads.length)} files is more than ${String(SESSION_ATTACHMENTS_MAX)}`,
    );
  }
  const out: Attachment[] = [];
  let total = 0;
  for (const upload of uploads) {
    const name = upload.name.slice(0, SESSION_ATTACHMENT_NAME_MAX);
    const tooLarge = () =>
      refuseAttachment(
        "size",
        `${name} is larger than ${String(SESSION_ATTACHMENT_MAX_BYTES / MIB)} MiB`,
        name,
      );
    if (upload.data.length > Math.ceil(SESSION_ATTACHMENT_MAX_BYTES / 3) * 4)
      tooLarge();
    if (!BASE64.test(upload.data))
      refuseAttachment("encoding", `${name} is not base64`, name);
    const bytes = Buffer.from(upload.data, "base64");
    if (bytes.length > SESSION_ATTACHMENT_MAX_BYTES) tooLarge();
    total += bytes.length;
    if (total > SESSION_ATTACHMENTS_TOTAL_BYTES) {
      refuseAttachment(
        "total",
        `the files are larger than ${String(SESSION_ATTACHMENTS_TOTAL_BYTES / MIB)} MiB together`,
        name,
      );
    }
    const type = sniffAttachment(bytes);
    if (type === null) {
      refuseAttachment(
        "type",
        `${name} is not a PNG, JPEG, GIF, WebP, PDF or UTF-8 text file`,
        name,
      );
    }
    out.push({ name, bytes, type });
  }
  return out;
}

async function saveAll(root: string, files: Attachment[]): Promise<string[]> {
  if (files.length === 0) return [];
  try {
    return await saveUploads(root, files);
  } catch (err) {
    if (err instanceof UploadsRefusedError) {
      throw new ConflictError("uploads-refused", { reason: err.message });
    }
    throw err;
  }
}

function withPaths(text: string, paths: string[], gap: string): string {
  if (paths.length === 0) return text;
  const files = `Attached files: ${paths.join(", ")}`;
  return text === "" ? files : `${text}${gap}${files}`;
}

/**
 * The stream message: images as image blocks, other files saved and named in the text.
 *
 * @remarks With no image the message stays a plain string, and an empty text block is never sent.
 */
async function streamContent(
  root: string,
  text: string,
  files: Attachment[],
): Promise<UserContent> {
  const images = files.filter((f) => f.type.kind === "image");
  const paths = await saveAll(
    root,
    files.filter((f) => f.type.kind !== "image"),
  );
  const body = withPaths(text.trim(), paths, "\n\n");
  if (images.length === 0) return body;
  const blocks: UserContentBlock[] = images.map((f) => ({
    type: "image",
    source: {
      type: "base64",
      media_type: f.type.mime,
      data: f.bytes.toString("base64"),
    },
  }));
  return body === "" ? blocks : [{ type: "text", text: body }, ...blocks];
}

const busyCards = new Set<string>();

interface ChatSend {
  sessionId: string;
  line: string;
  text: string;
  path: string | null;
  offset: number;
}

const lastSends = new Map<string, ChatSend>();

/**
 * Keep both the typed text and the delivered line so saved attachment paths stay out of chat.
 *
 * @remarks Kept in memory only. A ticket prompt or a supervisor send never reaches it. The offset
 * protects an older identical line when a stopped turn writes nothing.
 */
export function lastChatSend(ownerId: string): ChatSend | undefined {
  return lastSends.get(ownerId);
}

export function clearChatSend(ownerId: string): void {
  lastSends.delete(ownerId);
}

/**
 * Run one input step on a card, refusing a second one while it runs.
 *
 * @remarks Replies and model changes share it, so their keys never interleave in one pane.
 */
export async function withCardBusy<T>(
  cardId: string,
  run: () => Promise<T>,
): Promise<T> {
  const hold = backgroundTurn();
  if (hold) await hold;
  if (busyCards.has(cardId)) throw new ConflictError("session-busy");
  busyCards.add(cardId);
  try {
    return await run();
  } finally {
    busyCards.delete(cardId);
  }
}

/** Decode the uploads and check the text, before any lock is taken. `cwd` is the folder whose commands the text may name. */
export async function checkedInput(
  text: string,
  uploads: SessionAttachmentUpload[],
  cwd: string,
  runtime: "stream" | "tmux" = "stream",
  providerId: string = NO_SESSION_PROVIDER_ID,
): Promise<Attachment[]> {
  const files = decodeAttachments(uploads);
  if (providerId === "codex") {
    if (files.some((file) => file.type.kind === "image"))
      refuseAttachment("type", "Codex chats do not accept images.");
    if (files.length) return files;
  }
  if (
    files.length === 0 ||
    getProvider(providerId).pane.typedLine(text) !== ""
  ) {
    await assertTypable(text, cwd, runtime, providerId);
  }
  return files;
}

export function cardCommandRoot(card: Card): string {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  return session ? rootOf(card, session) : (card.workspacePath ?? "");
}

/** Keep command lookup here because routes must not import the providers module. */
export async function cardCommands(card: Card) {
  return chatCommands(
    cardCommandRoot(card),
    undefined,
    isStreamCard(card) ? "stream" : "tmux",
  );
}

export interface StreamInputTarget {
  provider: string;
  ownerId: string;
  sessionId: string;
  root: string;
  commandRoot?: string;
}

/** Write one reply to a stream session: `confirmed` when written now, `queued` while a turn runs. */
async function sendStreamInput(
  target: StreamInputTarget,
  text: string,
  files: Attachment[],
  continuation = false,
): Promise<InputResult> {
  const content =
    files.length === 0 ? text : await streamContent(target.root, text, files);
  const sent = await sessionTools.sendStream(
    target.ownerId,
    target.sessionId,
    content,
    false,
    text.trim(),
    files.map(({ name, type }) => ({ name, kind: type.kind })),
    ...(continuation ? ([true] as const) : ([] as const)),
  );
  return sent === "sent" ? "confirmed" : "queued";
}

/**
 * Write one reply of the user to a stream session that a card does not own.
 *
 * @remarks `accepts` runs under the owner's busy lock and throws when the owner cannot take a
 * message now.
 */
export async function streamSendInput(
  target: StreamInputTarget,
  text: string,
  uploads: SessionAttachmentUpload[],
  accepts: () => void,
  options: {
    id?: string;
    continuation?: boolean;
    arrival?: number;
    delivery?: Delivery;
  } = {},
): Promise<InputResult> {
  if (
    !options.id &&
    target.provider === "codex" &&
    (options.delivery === "steer" ||
      (!options.delivery &&
        sessionTools.streamStatus(target.ownerId, target.sessionId).canSteer))
  )
    options = { ...options, id: randomUUID() };
  if (options.id) {
    const arrival = options.arrival ?? stopCount();
    const id = options.id;
    const known = knownMessage(id, target.sessionId);
    if (known) return known;
    return withTurnAdmission(async () => {
      const files = await checkedInput(
        text,
        uploads,
        target.commandRoot ?? target.root,
        "stream",
        target.provider,
      );
      const paths = await saveAll(target.root, files);
      return withCardBusy(target.ownerId, () => {
        const duplicate = knownMessage(id, target.sessionId);
        if (duplicate) return Promise.resolve(duplicate);
        accepts();
        return Promise.resolve(
          enqueueMessage(
            {
              ownerId: target.ownerId,
              sessionId: target.sessionId,
              id,
              text,
              state: "waiting",
              system: false,
              files: files.map(({ name, bytes, type }, i) => ({
                name,
                kind: type.kind,
                path: paths[i],
                sha256: hash("sha256", bytes),
                size:
                  type.kind === "image"
                    ? Math.ceil(bytes.length / 3) * 4
                    : paths[i].length,
              })),
            },
            arrival,
            options.delivery,
          ),
        );
      });
    });
  }
  return withTurnAdmission(async () => {
    const files = await checkedInput(
      text,
      uploads,
      target.commandRoot ?? target.root,
      "stream",
      target.provider,
    );
    return withCardBusy(target.ownerId, async () => {
      accepts();
      return sendStreamInput(target, text, files, options.continuation);
    });
  });
}

/**
 * Type one reply of the user into the card's running claude, or write it to its stream session.
 *
 * @remarks
 * The state check and the send are not atomic, so a second reply on the same card while
 * the first runs is refused with `session-busy` instead of interleaving its keys. A stream
 * message written while a turn runs is `queued`: the CLI reads it after that turn.
 */
export async function userSendInput(
  card: Card,
  text: string,
  uploads: SessionAttachmentUpload[] = [],
  id?: string,
  sessionId?: string,
  arrival = stopCount(),
  delivery?: Delivery,
): Promise<InputResult> {
  if (sessionId !== undefined && sessionId !== card.activeSessionId)
    throw new ConflictError("session-changed");
  if (
    !id &&
    isStreamCard(card) &&
    sessionProvider(liveSession(card)) === "codex" &&
    (delivery === "steer" ||
      (!delivery &&
        sessionTools.streamStatus(card.id, liveSession(card).id).canSteer))
  )
    id = randomUUID();
  if (id && isStreamCard(card)) {
    const session = liveSession(card);
    return streamSendInput(
      {
        provider: sessionProvider(session),
        ownerId: card.id,
        sessionId: session.id,
        root: rootOf(card, session),
      },
      text,
      uploads,
      () => {
        if (boardRepository.getCard(card.id)?.activeSessionId !== session.id)
          throw new ConflictError("session-changed");
        assertStreamAccepts(card, session);
      },
      { id, arrival, delivery },
    );
  }
  return withTurnAdmission(async () => {
    const active = card.sessions?.find((s) => s.id === card.activeSessionId);
    const files = await checkedInput(
      text,
      uploads,
      cardCommandRoot(card),
      isStreamCard(card) ? "stream" : "tmux",
      active ? sessionProvider(active) : NO_SESSION_PROVIDER_ID,
    );
    return withCardBusy(card.id, async () => {
      if (
        sessionId !== undefined &&
        (sessionId !== card.activeSessionId ||
          sessionId !== boardRepository.getCard(card.id)?.activeSessionId)
      )
        throw new ConflictError("session-changed");
      const session = liveSession(card);
      if (session.runtime === "stream") {
        assertStreamAccepts(card, session);
        return sendStreamInput(
          {
            provider: sessionProvider(session),
            ownerId: card.id,
            sessionId: session.id,
            root: rootOf(card, session),
          },
          text,
          files,
        );
      }
      assertKeysAllowed(card, session);
      const capture = await getProvider(
        sessionProvider(session),
      ).pane.captureForInput(`=${session.tmuxSession}:`);
      if ("reason" in capture) refuseInput(capture.reason);
      const line =
        files.length === 0
          ? text
          : withPaths(text, await saveAll(rootOf(card, session), files), " ");
      const path = await currentTranscriptPath(card, session);
      const before =
        path === null
          ? null
          : await getProvider(sessionProvider(session)).history.readFrom(
              path,
              0,
              0,
            );
      const result = await sessionTools.send(card, session, line, "user_input");
      lastSends.set(card.id, {
        line,
        sessionId: session.id,
        text,
        path,
        offset: before?.size ?? 0,
      });
      return result;
    });
  });
}

export function cardInputBusy(): boolean {
  return busyCards.size > 0;
}

setQueueValidator((row, text) => {
  const { root, provider } = queueTextTarget(row.ownerId, row.sessionId);
  return assertTypable(text, root, "stream", provider);
});
