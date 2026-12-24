import type { QueueRow } from "../../../shared/chat-queue.js";

function reasonText(state: "held" | "failed", reason: string | null) {
  if (state === "held" && (reason === "not-sent" || reason === "file-missing"))
    return "An earlier message was not sent.";
  switch (reason) {
    case "stopped":
    case "the turn was stopped":
      return state === "held"
        ? "you stopped the turn"
        : "The turn was stopped.";
    case "the turn failed":
      return "The turn failed.";
    case "usage-limit":
      return "The usage limit was reached.";
    case "cap-reached":
    case "the spend cap was reached":
      return "The spend cap was reached.";
    case "restart":
      return "Dispatch restarted.";
    case "exit":
      return "The session ended.";
    case "queue-read-failed":
      return "Dispatch could not read the queue.";
    case "file-missing":
      return "An attached file is missing.";
    case "launch-failed":
      return "The session could not start.";
    case "claim-failed":
      return "Dispatch could not start the next message.";
    case "not-sent":
      return "The session did not accept the message.";
    default:
      return "";
  }
}

function queuePresentation({
  state,
  reason,
}: Pick<QueueRow, "state" | "reason">) {
  switch (state) {
    case "waiting":
      return {
        label: "Sends after this turn",
        detail: "",
        send: "Send next",
        copy: false,
      };
    case "held":
      return {
        label: "Held",
        detail: reasonText(state, reason),
        send: "Send now",
        copy: false,
      };
    case "failed":
      return {
        label:
          reason === "unknown"
            ? "Claude possibly has this message"
            : "Not sent",
        detail: reasonText(state, reason),
        send: "Send again",
        copy: reason === "unknown",
      };
    default:
      return null;
  }
}

/**
 * Reserve the third slot for the disclosure when the queue overflows.
 *
 * @remarks Adapted from T3 Code's QueuedRunsControl.
 */
export function queuePreview(rows: readonly QueueRow[], expanded: boolean) {
  const items = rows.flatMap((row) => {
    const presentation = queuePresentation(row);
    return presentation ? [{ row, presentation }] : [];
  });
  const collapsible = items.length > 3;
  return {
    count: items.length,
    held: items.find((item) => item.row.state === "held")?.row,
    collapsible,
    visible: collapsible && !expanded ? items.slice(0, 2) : items,
  };
}

export function focusAfterRemove(
  index: number,
  remaining: number,
  state: QueueRow["state"] | undefined,
) {
  if (state !== undefined && state !== "removed") return undefined;
  return remaining ? Math.min(index, remaining - 1) : null;
}
