import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import fs, { lstat, mkdir, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import {
  ConflictError,
  HttpError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_IMAGE_MAX_BYTES,
  sniffAttachment,
  cleanUploadName,
  UPLOAD_EXPIRED,
  SESSION_FILES_MAX_BYTES,
  type UploadedAttachment,
} from "../../../shared/session-attachments.js";

const directory = path.resolve(DISPATCH_DIR, "chat-uploads");
const lifetime = 24 * 60 * 60 * 1000;
const validId = /^[a-f0-9]{32}$/;

const reservations = new Map<string, number>();
let admission = Promise.resolve();

async function availableBytes() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory())
    throw new Error("Invalid upload directory");
  const pending = new Map(reservations);
  let available = SESSION_FILES_MAX_BYTES;
  for (const size of pending.values()) available -= size;
  const cutoff = Date.now() - lifetime;
  for (const id of await readdir(directory)) {
    if (pending.has(id)) continue;
    const file = path.join(directory, id);
    const stat = await lstat(file);
    if (!stat.isFile()) continue;
    if (validId.test(id) && stat.mtimeMs <= cutoff) await unlink(file);
    else available -= stat.size;
  }
  return available;
}

export function storageFull() {
  return new ConflictError("upload-storage-full", {
    reason:
      "Upload storage is full. Try a smaller file or wait for uploads to expire after 24 hours.",
  });
}

/**
 * Reserve the full file before writing any bytes.
 * @remarks Serialize admission so an in-progress write counts once even if it finishes during a directory scan.
 */
export function reserveUpload(size?: number) {
  const slot = admission.then(async () => {
    const available = await availableBytes();
    const limit = size ?? Math.min(available, SESSION_ATTACHMENT_MAX_BYTES);
    if (limit <= 0 || limit > available) throw storageFull();
    const uploadId = randomBytes(16).toString("hex");
    reservations.set(uploadId, limit);
    return {
      uploadId,
      limit,
      release: () => {
        reservations.delete(uploadId);
      },
    };
  });
  admission = slot.then(
    () => {},
    () => {},
  );
  return slot;
}

export async function stageUpload(
  originalName: string,
  bytes: Buffer,
  reserved?: Awaited<ReturnType<typeof reserveUpload>>,
): Promise<UploadedAttachment> {
  const name = cleanUploadName(originalName);
  if (!name) throw new ValidationError("invalid-attachment");
  if (bytes.length > SESSION_ATTACHMENT_MAX_BYTES)
    throw new HttpError(413, "too-large", {
      reason: "Choose a file up to 50 MiB.",
    });
  const type = sniffAttachment(bytes);
  if (!type)
    throw new ValidationError("invalid-attachment", {
      reason: "The file is empty. Choose another file.",
    });
  if (type.kind === "image" && bytes.length > SESSION_IMAGE_MAX_BYTES)
    throw new HttpError(413, "too-large", {
      reason: "Choose an image up to 10 MiB or another file up to 50 MiB.",
    });
  const slot = reserved ?? (await reserveUpload(bytes.length));
  const { uploadId } = slot;
  try {
    if (reservations.get(uploadId) !== slot.limit || bytes.length > slot.limit)
      throw new ValidationError("invalid-attachment");
    if (!(await lstat(directory)).isDirectory())
      throw new Error("Invalid upload directory");
    const file = path.join(directory, uploadId);
    const handle = await open(file, "wx", 0o600);
    try {
      await fs.writeFile(handle, bytes);
    } catch (error) {
      await unlink(file);
      throw error;
    } finally {
      await handle.close();
    }
  } finally {
    slot.release();
  }
  return {
    uploadId,
    name,
    kind: type.kind,
    mime: type.mime,
    size: bytes.length,
  };
}

export function removeUpload(id: string) {
  if (!validId.test(id)) throw new ValidationError("invalid-attachment");
  const removal = admission.then(async () => {
    if (reservations.has(id)) return;
    try {
      if (!(await lstat(directory)).isDirectory())
        throw new Error("Invalid upload directory");
      const file = path.resolve(directory, id);
      if (!file.startsWith(directory + path.sep))
        throw new ValidationError("invalid-attachment");
      await unlink(file);
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      )
        throw error;
    }
  });
  admission = removal.catch(() => {});
  return removal;
}

export function readUpload(uploadId: string) {
  return accessUpload(uploadId, (handle) => handle.readFile());
}

export function uploadSize(uploadId: string) {
  return accessUpload(uploadId, (_, size) => size);
}

async function accessUpload<T>(
  uploadId: string,
  read: (file: fs.FileHandle, size: number) => T | Promise<T>,
): Promise<T> {
  const missing = new ValidationError("invalid-attachment", {
    expiredUploadId: uploadId,
    reason: UPLOAD_EXPIRED,
  });
  if (!validId.test(uploadId) || reservations.has(uploadId)) throw missing;
  try {
    if (!(await lstat(directory)).isDirectory()) throw missing;
    const handle = await open(
      path.join(directory, uploadId),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > SESSION_ATTACHMENT_MAX_BYTES ||
        stat.mtimeMs <= Date.now() - lifetime
      )
        throw missing;
      return await read(handle, stat.size);
    } finally {
      await handle.close();
    }
  } catch {
    throw missing;
  }
}

export function inlineImageBudget() {
  let remaining = 10 * 1024 * 1024;
  return (size: number) => {
    if (size > 5 * 1024 * 1024 || size > remaining) return false;
    remaining -= size;
    return true;
  };
}
