import { hash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_UPLOADS_DIR,
  sniffAttachment,
  type SessionAttachment,
  type SniffedType,
} from "../../../shared/session-attachments.js";
import {
  listAttachments,
  findAttachment,
  saveAttachments,
  type StoredAttachment,
} from "./data/index.js";

function reference({
  id,
  name,
  kind,
  mime,
  size,
}: StoredAttachment): SessionAttachment {
  return { id, name, kind, mime, size };
}

export function registerAttachments(
  sessionId: string,
  ownerId: string,
  files: { name: string; type: SniffedType; bytes: Buffer }[],
  paths: string[],
) {
  if (!files.length) return [];
  const rows = files.map(({ name, type, bytes }, index) => ({
    id: randomUUID(),
    name: name.split(/[\\/]/).pop() || "file",
    kind: type.kind,
    mime: type.mime,
    size: bytes.length,
    sha256: hash("sha256", bytes),
    path: paths[index],
  }));
  saveAttachments(sessionId, ownerId, rows);
  const stored = listAttachments(sessionId);
  return rows.map((row) =>
    reference(
      stored.find(
        (file) => file.path === row.path && file.sha256 === row.sha256,
      ) ?? row,
    ),
  );
}

export function matchAttachments(
  sessionId: string,
  text: string,
  digests: readonly string[],
  counts?: ReadonlyMap<string, number>,
) {
  const rows = listAttachments(sessionId, digests.length > 0);
  const attachments: SessionAttachment[] = [];
  const marker = "Attached files: ";
  const start = text.lastIndexOf(marker);
  if (start === 0 || (start > 0 && /\s/.test(text[start - 1]))) {
    let rest = text.slice(start + marker.length);
    while (rest) {
      const match = rows.find(
        (file) => rest === file.path || rest.startsWith(file.path + ", "),
      );
      if (!match) break;
      attachments.push(reference(match));
      rest = rest.slice(match.path.length + 2);
    }
    if (rest) attachments.length = 0;
    else if (attachments.length)
      text = text.slice(0, start).replace(/(?:\n\n| )$/, "");
  }
  const blockCounts = new Map<string, number>();
  for (const digest of digests) {
    const images = rows.filter(
      (file) => file.kind === "image" && file.sha256 === digest,
    );
    const index = blockCounts.get(digest) ?? counts?.get(digest) ?? 0;
    blockCounts.set(digest, index + 1);
    const image = images[index] ?? images.at(-1);
    if (!image) return undefined;
    attachments.push(reference(image));
  }
  return attachments.length ? { text, attachments } : undefined;
}

/** Verify the same bytes that leave the server because a workspace can change after a send. */
export async function readPicture(file: StoredAttachment) {
  const dir = path.dirname(file.path);
  if (
    file.kind !== "image" ||
    file.size <= 0 ||
    file.size > SESSION_ATTACHMENT_MAX_BYTES ||
    path.basename(dir) !== SESSION_UPLOADS_DIR ||
    path.resolve(file.path) !== file.path
  )
    return null;
  try {
    if ((await realpath(file.path)) !== file.path) return null;
    const handle = await open(
      file.path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== file.size) return null;
      const bytes = Buffer.alloc(file.size + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== file.size) return null;
      const data = bytes.subarray(0, bytesRead);
      const type = sniffAttachment(data);
      return type?.kind === "image" &&
        type.mime === file.mime &&
        hash("sha256", data) === file.sha256
        ? data
        : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function sessionPicture(sessionId: string, id: string) {
  const file = findAttachment(sessionId, id);
  if (!file) return null;
  const bytes = await readPicture(file);
  return bytes ? { bytes, mime: file.mime } : null;
}

export function uploadLocation(sessionId: string, id: string) {
  const file = findAttachment(sessionId, id);
  return file && { path: file.path, sha256: file.sha256 };
}
