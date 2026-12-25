export const SESSION_UPLOAD_ID_MAX = 128;

export const SESSION_ATTACHMENTS_MAX = 100;

export const SESSION_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

export const SESSION_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export const SESSION_ATTACHMENTS_TOTAL_BYTES = 80 * 1024 * 1024;

const SESSION_ATTACHMENT_NAME_MAX = 120;

export const SESSION_UPLOADS_DIR = ".dispatch-uploads";

export const UPLOAD_EXPIRED = "Upload expired. Retry the upload.";
export const SESSION_FILES_MAX_BYTES = 500 * 1024 * 1024;

export function cleanUploadName(name: string) {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/\p{Cc}/gu, "")
    .replace(/\.{2,}/g, ".")
    .trim();
  return base === "." ? "" : base;
}

export type SessionAttachmentKind = "image" | "pdf" | "text" | "file";

export interface SniffedType {
  kind: SessionAttachmentKind;
  ext: string;
  mime: string;
}

export type SessionAttachmentUpload =
  | { name: string; data: string }
  | { name: string; uploadId: string };

export interface UploadedAttachment extends Omit<SessionAttachment, "id"> {
  uploadId: string;
}

export type ReadyUpload = UploadedAttachment & { preview?: string };

export type AttachmentUploader = (
  file: File,
  signal: AbortSignal,
) => Promise<ReadyUpload>;

const metadata = new WeakMap<
  SessionAttachmentUpload,
  UploadedAttachment & {
    preview: string | null;
    expired?: boolean;
  }
>();

export function uploadReference(file: ReadyUpload, preview: string | null) {
  const ref = { name: file.name, uploadId: file.uploadId };
  metadata.set(ref, { ...file, preview: file.preview ?? preview });
  return ref;
}

export function markExpired(
  uploads: readonly SessionAttachmentUpload[],
  body: unknown,
) {
  if (!body || typeof body !== "object") return;
  const ids = new Set<unknown>(
    "expiredUploadIds" in body && Array.isArray(body.expiredUploadIds)
      ? body.expiredUploadIds
      : "expiredUploadId" in body
        ? [body.expiredUploadId]
        : [],
  );
  for (const ref of uploads) {
    const entry = metadata.get(ref);
    if (entry && ids.has(entry.uploadId)) entry.expired = true;
  }
}

export function uploadExpired(ref: SessionAttachmentUpload) {
  return metadata.get(ref)?.expired === true;
}

const binary: SniffedType = {
  kind: "file",
  ext: "",
  mime: "application/octet-stream",
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0) =>
  sig.every((b, i) => bytes[at + i] === b);

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/**
 * The attachment type of a file from its bytes, or null for an empty file.
 *
 * @remarks The name and the declared MIME type are never read. Text is UTF-8 with no NUL byte, and all other bytes can travel by path.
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
  if (bytes.includes(0)) return binary;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return binary;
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
  let ext = type?.kind === "file" && dot > 0 ? clean.slice(dot + 1) : named;
  if (type !== undefined && type.kind !== "file") {
    const fits =
      type.kind === "text"
        ? named !== "" && !BINARY_EXTS.has(named)
        : named === type.ext || (type.ext === "jpg" && named === "jpeg");
    if (!fits) ext = type.ext;
  }
  if (stem === "") stem = "file";
  ext = ext.slice(0, SESSION_ATTACHMENT_NAME_MAX - 2);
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
  return uploads.map((ref, index) => {
    const { name } = ref;
    if ("uploadId" in ref) {
      const info = metadata.get(ref) ?? binary;
      return {
        id: "pending-" + index,
        name,
        kind: info.kind,
        mime: info.mime,
        size: metadata.get(ref)?.size ?? 0,
      };
    }
    const { data } = ref;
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
    const ref = uploads[i];
    if (file.kind !== "image") return;
    const src =
      "data" in ref
        ? "data:" + file.mime + ";base64," + ref.data
        : metadata.get(ref)?.preview;
    if (src) previews[file.id] = src;
  });
  return { attachments, previews };
}
