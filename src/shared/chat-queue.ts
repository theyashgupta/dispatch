import type { ChatEvent } from "./transcript-events.js";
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

export const queueKinds = new Set<string>(["chat", "card", "review"]);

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

function messageContent(row: QueueRow) {
  const attachments = row.files.filter(
    (file): file is SessionAttachment =>
      file.id !== undefined &&
      file.mime !== undefined &&
      file.size !== undefined &&
      (file.kind === "image" || file.kind === "text" || file.kind === "pdf"),
  );
  return attachments.length === row.files.length && attachments.length
    ? { text: row.text, attachments }
    : {
        text: [row.text, ...row.files.map((file) => file.name)]
          .filter(Boolean)
          .join("\n"),
      };
}

export function queueTimeline(
  source: QueueRow[] | undefined,
  events: ChatEvent[],
  hidden: string | undefined,
  blocked: boolean,
  previous: QueueRow[] = [],
  removed: string[] = [],
  sessionId?: string,
) {
  const rows = source?.filter((row) => row.id !== hidden) ?? [];
  const current = (row: QueueRow) =>
    sessionId === undefined || row.sessionId === sessionId;
  const active = rows.filter(current);
  const starting = blocked
    ? undefined
    : active.find((row) => row.state === "waiting");
  const pending = previous
    .filter(
      (old) =>
        current(old) &&
        !removed.includes(old.id) &&
        !source?.some((row) => row.id === old.id),
    )
    .concat(active.filter((row) => row.state === "sending"))
    .filter(
      ({ updatedAt, state, text }) =>
        !events.some(
          (e) =>
            e.type === "user" &&
            !e.parent &&
            (state !== "waiting" ||
              (!text.trim() && e.text === "[image]") ||
              e.text.trim() === text.trim() ||
              e.text.startsWith(
                (text.trim() ? text.trim() + "\n\n" : "") + "Attached files:",
              )) &&
            e.at &&
            updatedAt !== undefined &&
            Date.parse(e.at) >= updatedAt,
        ),
    )
    .concat(active.filter((row) => row.state === "waiting"));
  const unchanged =
    previous.length === pending.length &&
    pending.every((r, i) => r === previous[i]);
  const copies = pending.filter(
    (row) => row.state !== "waiting" || row === starting || !rows.includes(row),
  );
  const seq = events.at(-1)?.seq ?? 0;
  return {
    rows: rows.filter((item) => item !== starting),
    starting: !!starting,
    claim: unchanged ? previous : pending,
    pending: copies.length > 0,
    events: copies.length
      ? events.concat(
          copies.map((row, index) => ({
            id: "queue-" + row.id,
            seq: seq + index + 1,
            type: "user" as const,
            ...messageContent(row),
          })),
        )
      : events,
  };
}
