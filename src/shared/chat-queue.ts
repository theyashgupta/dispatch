import type { SessionAttachment } from "./session-attachments.js";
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
