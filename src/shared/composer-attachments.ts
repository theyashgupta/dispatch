import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_IMAGE_MAX_BYTES,
  SESSION_ATTACHMENTS_MAX,
  SESSION_ATTACHMENTS_TOTAL_BYTES,
  sniffAttachment,
  type SessionAttachmentKind,
} from "./session-attachments.js";

export interface AttachmentCandidate {
  name: string;
  size: number;
  bytes: Uint8Array;
}

export interface AttachmentAdmission<T extends AttachmentCandidate> {
  accepted: (T & { kind: SessionAttachmentKind })[];
  refusals: string[];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1).replace(/\.0$/, "")} MB`;
}

/**
 * Admit the candidate files that fit beside the held ones, in order.
 *
 * @remarks Adapted from T3 Code chatAttachment.ts and useComposerAttachmentIntake.ts. Only images share a byte budget.
 */
export function admitAttachments<T extends AttachmentCandidate>(
  held: readonly { size: number; kind: SessionAttachmentKind }[],
  candidates: readonly T[],
): AttachmentAdmission<T> {
  const accepted: AttachmentAdmission<T>["accepted"] = [];
  const refusals: string[] = [];
  let count = held.length;
  let total = held.reduce(
    (sum, a) => sum + (a.kind === "image" ? a.size : 0),
    0,
  );
  for (const file of candidates) {
    const type = sniffAttachment(file.bytes);
    const image = type?.kind === "image";
    const limit = image
      ? SESSION_IMAGE_MAX_BYTES
      : SESSION_ATTACHMENT_MAX_BYTES;
    let reason = "";
    if (count >= SESSION_ATTACHMENTS_MAX)
      reason = "Send up to 100 files at a time.";
    else if (file.size > limit)
      reason = image
        ? "Choose an image up to 10 MiB."
        : "Choose a file up to 50 MiB.";
    else if (!type || !file.size)
      reason = "The file is empty. Choose another file.";
    else if (image && total + file.size > SESSION_ATTACHMENTS_TOTAL_BYTES)
      reason = "Images can total up to 80 MiB. Send fewer images at once.";
    if (reason || !type) {
      refusals.push(file.name + " was not added. " + reason);
      continue;
    }
    accepted.push({ ...file, kind: type.kind });
    count += 1;
    if (type.kind === "image") total += file.size;
  }
  return { accepted, refusals };
}

export function unreadableRefusal(name: string): string {
  return `${name} was not added: it could not be read. Choose another file.`;
}

export function hasSendableContent(text: string, attachments: number): boolean {
  return text.trim() !== "" || attachments > 0;
}

/** Office apps and spreadsheets put an image rendition next to the copied text, with an HTML or RTF form beside the plain text. A Finder file copy carries only plain text (the file name) and the file, and a screenshot carries the file alone. */
export function pasteTakesFiles(
  types: readonly string[],
  plainText: string,
  fileCount: number,
): boolean {
  if (fileCount === 0) return false;
  const richText = types.includes("text/html") || types.includes("text/rtf");
  return !(richText && plainText.trim() !== "");
}
