export const SESSION_ATTACHMENTS_MAX = 5;

export const SESSION_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

export const SESSION_ATTACHMENTS_TOTAL_BYTES = 10 * 1024 * 1024;

export const SESSION_ATTACHMENT_NAME_MAX = 120;

export const SESSION_UPLOADS_DIR = ".dispatch-uploads";

export function codexImageRefusal(switching = false) {
  return switching
    ? "Codex does not accept images. Remove the image or change provider."
    : "Codex does not accept images. Remove the image.";
}

export type SessionAttachmentKind = "image" | "pdf" | "text";

export interface SniffedType {
  kind: SessionAttachmentKind;
  ext: string;
  mime: string;
}

export interface SessionAttachmentUpload {
  name: string;
  data: string;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0) =>
  sig.every((b, i) => bytes[at + i] === b);

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/**
 * The attachment type of a file from its bytes, or null for a type the composer refuses.
 *
 * @remarks The name and the declared MIME type are never read. Text is UTF-8 with no NUL byte, so a binary file renamed to `.txt` is refused.
 */
export function sniffAttachment(bytes: Uint8Array): SniffedType | null {
  if (bytes.length === 0) return null;
  if (startsWith(bytes, PNG))
    return { kind: "image", ext: "png", mime: "image/png" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff]))
    return { kind: "image", ext: "jpg", mime: "image/jpeg" };
  if (bytes.length >= 6 && ascii(bytes, 0, 4) === "GIF8")
    return { kind: "image", ext: "gif", mime: "image/gif" };
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  )
    return { kind: "image", ext: "webp", mime: "image/webp" };
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === "%PDF-")
    return { kind: "pdf", ext: "pdf", mime: "application/pdf" };
  if (bytes.includes(0)) return null;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return { kind: "text", ext: "txt", mime: "text/plain" };
}

const BINARY_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "pdf"]);

/**
 * The base name with every character outside `[A-Za-z0-9._-]` replaced.
 *
 * @remarks Leading dots are dropped so the name never hides or climbs a folder. With a sniffed type the extension follows the bytes, so a text file named `.png` is saved as `.txt`, and the cut keeps it.
 */
export function safeAttachmentName(name: string, type?: SniffedType): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^\w.-]/g, "_").replace(/^\.+/, "");
  const dot = clean.lastIndexOf(".");
  const named = dot > 0 ? clean.slice(dot + 1).toLowerCase() : "";
  let stem = dot > 0 ? clean.slice(0, dot) : clean;
  let ext = named;
  if (type !== undefined) {
    const fits =
      type.kind === "text"
        ? named !== "" && !BINARY_EXTS.has(named)
        : named === type.ext || (type.ext === "jpg" && named === "jpeg");
    if (!fits) ext = type.ext;
  }
  if (stem === "") stem = "file";
  const room = SESSION_ATTACHMENT_NAME_MAX - (ext === "" ? 0 : ext.length + 1);
  return ext === "" ? stem.slice(0, room) : `${stem.slice(0, room)}.${ext}`;
}

export interface SessionAttachment {
  id: string;
  name: string;
  kind: SessionAttachmentKind;
  mime: string;
  size: number;
}

export function pendingAttachments(
  uploads: SessionAttachmentUpload[],
): SessionAttachment[] {
  return uploads.map(({ name, data }, index) => {
    const header = Uint8Array.from(atob(data.slice(0, 16)), (c) =>
      c.charCodeAt(0),
    );
    const type = sniffAttachment(header);
    const size = Math.floor((data.replace(/=+$/, "").length * 3) / 4);
    return {
      id: "pending-" + index,
      name,
      kind: type?.kind ?? "text",
      mime: type?.mime ?? "text/plain",
      size,
    };
  });
}

export function attachmentDraft(uploads: SessionAttachmentUpload[]) {
  const attachments = pendingAttachments(uploads);
  const previews: Record<string, string> = {};
  attachments.forEach((file, i) => {
    if (file.kind === "image")
      previews[file.id] = "data:" + file.mime + ";base64," + uploads[i].data;
  });
  return { attachments, previews };
}
