import { DEFAULT_AGENT_LABEL } from "../../../shared/stream-session.js";
import type { SessionAttachment } from "../../../shared/session-attachments.js";
import type { QueueRow } from "../../../shared/chat-queue.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";

function reasonText(
  state: "held" | "failed",
  reason: string | null,
  agent: string,
) {
  if (state === "held" && (reason === "not-sent" || reason === "file-missing"))
    return "an earlier message was not sent";
  switch (reason) {
    case "stopped":
    case "the turn was stopped":
      return state === "held" ? "you stopped the turn" : "the turn was stopped";
    case "the turn failed":
      return "the turn failed";
    case "usage-limit":
      return "the usage limit was reached";
    case "cap-reached":
    case "the spend cap was reached":
      return "the spend cap was reached";
    case "restart":
      return "Dispatch restarted";
    case "exit":
      return "the session ended";
    case "queue-read-failed":
      return "Dispatch could not read the queue";
    case "file-missing":
      return "an attached file is missing";
    case "memory-pressure":
      return `there is not enough free memory to start ${agent}`;
    case "chat-cap-reached":
      return "the chat limit was reached";
    case "claude-missing":
      return `Dispatch could not find ${agent}`;
    case "account-renewal-stuck":
      return "account renewal stalled";
    case "account-unknown":
      return "the selected account was removed";
    case "account-folder-missing":
      return "the account folder is missing";
    case "account-signed-out":
      return "the account is signed out";
    case "unknown-chat":
      return "the chat no longer exists";
    case "session-busy":
      return "the session is busy";
    case "stream-running":
      return "the session is already running";
    case "launch-failed":
      return "the session could not start";
    case "claim-failed":
      return "Dispatch could not start the next message";
    case "not-sent":
      return "the session did not accept the message";
    default:
      return "";
  }
}

function queuePresentation(
  { state, reason }: Pick<QueueRow, "state" | "reason">,
  running: boolean,
  agent: string,
) {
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
        detail: reasonText(state, reason, agent),
        send: running ? "Send next" : "Send now",
        copy: false,
      };
    case "failed":
      if (reason === "steer-unknown")
        return {
          label: "This message may not have been delivered",
          detail: "",
          send: "Send again",
          copy: true,
        };
      return {
        label:
          reason === "unknown"
            ? `${agent} possibly has this message`
            : "Not sent",
        detail: reasonText(state, reason, agent),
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
export function queuePreview(
  rows: readonly QueueRow[],
  expanded: boolean,
  running = false,
  agent = DEFAULT_AGENT_LABEL,
) {
  const items = rows.flatMap((row) => {
    const presentation = queuePresentation(row, running, agent);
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

function messageContent(row: QueueRow) {
  const attachments = row.files.filter(
    (file): file is SessionAttachment =>
      file.id !== undefined &&
      file.mime !== undefined &&
      file.size !== undefined &&
      (file.kind === "image" ||
        file.kind === "text" ||
        file.kind === "pdf" ||
        file.kind === "file"),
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
) {
  const rows = source?.filter((row) => row.id !== hidden) ?? [];
  const starting = blocked
    ? undefined
    : rows.find((row) => row.state === "waiting");
  const pending = previous
    .filter(
      (old) =>
        !removed.includes(old.id) && !source?.some((row) => row.id === old.id),
    )
    .concat(rows.filter((row) => row.state === "sending"))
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
    .concat(rows.filter((row) => row.state === "waiting"));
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
