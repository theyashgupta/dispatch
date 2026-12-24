export interface QueueCommandResponse {
  state: "waiting" | "sending" | "held" | "failed" | "removed" | "delivered";
}
export interface QueueListResponse {
  rows: Array<
    QueueCommandResponse & {
      id: string;
      ownerId: string;
      sessionId: string;
      text: string;
      files: { name: string; kind: string }[];
      position: number;
      rev: number;
      reason: string | null;
      holdId: string | null;
    }
  >;
}
export interface ReleaseResponse {
  ok: true;
}
