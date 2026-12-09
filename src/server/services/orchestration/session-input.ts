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
  KEYLESS_STATES,
  MODE_CHARACTERS,
} from "../../../shared/session-input-rules.js";
import { saveUploads, UploadsRefusedError } from "../infra/session-uploads.js";
import { ConflictError, ValidationError } from "../domain/errors.js";
import type {
  UserContent,
  UserContentBlock,
} from "../domain/stream-protocol.js";
import {
  sendConfirmed,
  typedLine,
  type SendResult,
} from "./supervisor-send.js";
import { rootOf } from "./supervisor-record.js";
import { sendStream, streamStatus } from "./stream-session.js";

export type InputResult = SendResult | "queued";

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
  send: sendConfirmed,
  sendStream,
  streamStatus,
};

/** The card's active session when it is a live stream session or has a tmux session, or the typed 409. */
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

/** Throw the typed 409 when the card is paused or the pane shows a dialog or a shell that a key must never reach. */
function assertKeysAllowed(card: Card, session: Session): void {
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  if (session.state !== undefined && KEYLESS_STATES.has(session.state)) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/**
 * Throw the typed 400 when a text cannot be typed as one line of input.
 *
 * @remarks
 * Claude Code reads a first `!`, `/`, `#`, `&` or `@` as an input mode (a shell command,
 * a CLI command, a memory write), so such a text is refused before the send. The check runs
 * on the line that is typed, so a leading control character cannot hide the mode key.
 */
function assertTypable(text: string): void {
  const line = typedLine(text);
  if (line === "") {
    throw new ValidationError("invalid-text", {
      reason: "text is empty after control characters are removed",
    });
  }
  if (MODE_CHARACTERS.has(line.charAt(0))) {
    throw new ValidationError("invalid-text", {
      reason: "text starts with a mode character",
    });
  }
}

/** Throw the typed 400 for an attachment that breaks a rule, naming the file and the rule. */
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
 * type comes from the bytes only; the name is never read for it.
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

/** Save attachments into the session's uploads folder, as the typed 409 when it cannot. */
async function saveAll(
  card: Card,
  session: Session,
  files: Attachment[],
): Promise<string[]> {
  if (files.length === 0) return [];
  try {
    return await saveUploads(rootOf(card, session), files);
  } catch (err) {
    if (err instanceof UploadsRefusedError) {
      throw new ConflictError("uploads-refused", { reason: err.message });
    }
    throw err;
  }
}

/** The message text with the saved file paths named after it. */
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
  card: Card,
  session: Session,
  text: string,
  files: Attachment[],
): Promise<UserContent> {
  const images = files.filter((f) => f.type.kind === "image");
  const paths = await saveAll(
    card,
    session,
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

/**
 * Run one input step on a card, refusing a second one while it runs.
 *
 * @remarks Replies and model changes share it, so their keys never interleave in one pane.
 */
export async function withCardBusy<T>(
  cardId: string,
  run: () => Promise<T>,
): Promise<T> {
  if (busyCards.has(cardId)) throw new ConflictError("session-busy");
  busyCards.add(cardId);
  try {
    return await run();
  } finally {
    busyCards.delete(cardId);
  }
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
): Promise<InputResult> {
  const files = decodeAttachments(uploads);
  if (files.length === 0 || typedLine(text) !== "") assertTypable(text);
  return withCardBusy(card.id, async () => {
    const session = liveSession(card);
    if (session.runtime === "stream") {
      assertStreamAccepts(card, session);
      const content =
        files.length === 0
          ? text
          : await streamContent(card, session, text, files);
      const sent = await sessionTools.sendStream(card.id, session.id, content);
      return sent === "sent" ? "confirmed" : "queued";
    }
    assertKeysAllowed(card, session);
    const line =
      files.length === 0
        ? text
        : withPaths(typedLine(text), await saveAll(card, session, files), " ");
    return await sessionTools.send(card, session, line, "user_input");
  });
}
