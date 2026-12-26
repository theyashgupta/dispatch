import {
  attachmentDraft,
  type SessionAttachmentUpload,
  type SessionAttachment,
} from "./session-attachments.js";

export type Delivery = "steer" | "queue";
export type SteerResult = "delivered" | "declined" | "unknown";

export interface QueueRow {
  id: string;
  ownerId: string;
  sessionId: string;
  text: string;
  files: ({ name: string; kind: string } & Partial<
    Pick<SessionAttachment, "id" | "mime" | "size">
  >)[];
  position: number;
  updatedAt?: number;
  rev: number;
  reason: string | null;
  holdId: string | null;
  state: "waiting" | "sending" | "held" | "failed" | "removed" | "delivered";
}

export const queueKinds = new Set<string>(["chat"]);

export function showsQueue(sessionId: string): boolean {
  const colon = sessionId.indexOf(":");
  return queueKinds.has(colon > 0 ? sessionId.slice(0, colon) : "card");
}

/** Keep previews alive only while the optimistic file objects are in use. */
const pictures = new WeakMap<QueueRow["files"][number], string>();

export function queuePictures(uploads: SessionAttachmentUpload[]) {
  const { attachments, previews } = attachmentDraft(uploads);
  for (const file of attachments) {
    const src = previews[file.id];
    if (src) pictures.set(file, src);
  }
  return attachments;
}

export function queuePicture(file: QueueRow["files"][number]) {
  return pictures.get(file);
}
