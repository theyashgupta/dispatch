import type { QueueRow } from "../../shared/chat-queue.js";
import { http, httpError } from "@/lib/http";

export async function listQueue(owner: string, signal: AbortSignal) {
  const result = await http<{ rows: QueueRow[] }>(
    "/api/queue?owner=" + encodeURIComponent(owner),
    { signal },
  );
  if (!result.ok) throw httpError("listQueue", result);
  return result.data.rows;
}

export async function queueState(id: string) {
  const result = await http<{ state: QueueRow["state"] }>(
    "/api/queue/" + encodeURIComponent(id),
  );
  if (result.ok) return result.data.state;
  if (result.status === 404 && result.error === "row-gone") return "missing";
  throw httpError("queueState", result);
}

export function changeQueue({
  action,
  row,
}: {
  action: "send" | "release" | "remove";
  row: QueueRow;
}) {
  const path = "/api/queue/" + encodeURIComponent(row.id);
  if (action === "remove") return http(path, { method: "DELETE" });
  const release = action === "release";
  return http(release ? "/api/queue/release" : path + "/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      release
        ? { sessionId: row.sessionId, holdId: row.holdId }
        : { rev: row.rev },
    ),
  });
}
