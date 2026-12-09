import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_ATTACHMENTS_MAX,
  SESSION_ATTACHMENTS_TOTAL_BYTES,
  sniffAttachment,
  type SessionAttachmentKind,
} from "../../../../shared/session-attachments.js";

export interface AttachmentCandidate {
  name: string;
  size: number;
  bytes: Uint8Array;
}

export interface AttachmentAdmission<T extends AttachmentCandidate> {
  accepted: (T & { kind: SessionAttachmentKind })[];
  refusals: string[];
}

const CHUNK = 0x8000;

/** A byte count as people read it: "512 B", "12 KB", "1.5 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1).replace(/\.0$/, "")} MB`;
}

/**
 * Admit the candidate files that fit beside the held ones, in order, and name each refused file.
 *
 * @remarks The type comes only from the file bytes through `sniffAttachment`, so a renamed binary is
 * refused, and it is read only for a file inside the size limits. Each accepted file counts toward the
 * limits of the files after it.
 */
export function admitAttachments<T extends AttachmentCandidate>(
  held: readonly { size: number }[],
  candidates: readonly T[],
): AttachmentAdmission<T> {
  const accepted: AttachmentAdmission<T>["accepted"] = [];
  const refusals: string[] = [];
  let count = held.length;
  let total = held.reduce((sum, a) => sum + a.size, 0);
  for (const file of candidates) {
    const refusal =
      count >= SESSION_ATTACHMENTS_MAX
        ? `${file.name} was not added: a message can carry at most ${String(SESSION_ATTACHMENTS_MAX)} files.`
        : file.size > SESSION_ATTACHMENT_MAX_BYTES
          ? `${file.name} was not added: each file can be at most ${formatBytes(SESSION_ATTACHMENT_MAX_BYTES)}.`
          : total + file.size > SESSION_ATTACHMENTS_TOTAL_BYTES
            ? `${file.name} was not added: the files of one message can be at most ${formatBytes(SESSION_ATTACHMENTS_TOTAL_BYTES)} together.`
            : null;
    if (refusal !== null) {
      refusals.push(refusal);
      continue;
    }
    const type = sniffAttachment(file.bytes);
    if (type === null) {
      refusals.push(
        `${file.name} was not added: only images (PNG, JPEG, GIF, WebP), PDF and UTF-8 text files can be sent.`,
      );
      continue;
    }
    accepted.push({ ...file, kind: type.kind });
    count += 1;
    total += file.size;
  }
  return { accepted, refusals };
}

/** The refusal for a file whose bytes could not be read, such as a dropped folder. */
export function unreadableRefusal(name: string): string {
  return `${name} was not added: it could not be read.`;
}

/**
 * The base64 text of some bytes.
 *
 * @remarks The bytes go to `btoa` in chunks, because one spread of a 5 MiB array overflows the call
 * stack.
 */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** True when a draft can be sent: some text, or at least one attachment with any text. */
export function hasSendableContent(text: string, attachments: number): boolean {
  return text.trim() !== "" || attachments > 0;
}

/**
 * Whether a paste adds its files as attachments or stays a text paste.
 *
 * @remarks Office apps and spreadsheets put an image rendition next to the copied text, with an HTML or RTF form beside the plain text. A Finder file copy carries only plain text (the file name) and the file, and a screenshot carries the file alone.
 */
export function pasteTakesFiles(
  types: readonly string[],
  plainText: string,
  fileCount: number,
): boolean {
  if (fileCount === 0) return false;
  const richText = types.includes("text/html") || types.includes("text/rtf");
  return !(richText && plainText.trim() !== "");
}
