import type { QueueRow } from "../../../../shared/chat-queue.js";
export type QueueCommandResponse = Pick<QueueRow, "state">;
export interface QueueListResponse {
  rows: QueueRow[];
}
export interface ReleaseResponse {
  ok: true;
}
