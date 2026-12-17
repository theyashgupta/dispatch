import type { Column } from "../../../../shared/types.js";

export interface PendingEntry {
  id?: string;
  type?: string;
  status?: string;
  description?: string;
  schedule?: string;
}

export interface PendingWork {
  tasks: readonly PendingEntry[];
  wakes: readonly PendingEntry[];
  receivedAt: string;
}

export interface SessionFacts {
  turn: "unknown" | "prompted" | "running" | "ended";
  waits: {
    kind: "dialog" | "supervisor";
    reason: string;
    from?: "watchdog";
  } | null;
  word: { kind: "NEEDS_INPUT" | "DONE"; reason: string } | null;
  pending: PendingWork | null;
  idle: boolean;
  endedReason: string;
  dispatchWorks: boolean;
}

export interface ColumnDecision {
  column: Extract<Column, "in_progress" | "needs_input" | "agent_done">;
  reason: string | undefined;
  kind:
    | "dispatch_works"
    | "dialog"
    | "supervisor"
    | "turn"
    | "status_word"
    | "pending_work"
    | "turn_ended";
}

/**
 * Decide the column of a card from the facts of the session that reports, or null for no change.
 *
 * @remarks The first rule that matches wins, and an unknown state keeps the column. In Review and
 * Parked leave only for a prompt, a dialog or a status word.
 * @see docs/ARCHITECTURE.md#column-transition-specification
 */
export function decideColumn(
  column: Column,
  facts: SessionFacts,
): ColumnDecision | null {
  if (column === "todo" || column === "inbox" || column === "done") return null;
  const works = (kind: ColumnDecision["kind"]): ColumnDecision | null =>
    column === "in_progress"
      ? null
      : { column: "in_progress", reason: undefined, kind };
  const aside = column === "parked" || column === "in_review";

  if (facts.dispatchWorks && !aside) return works("dispatch_works");
  if (facts.waits !== null)
    return {
      column: "needs_input",
      reason: facts.waits.reason,
      kind: facts.waits.kind,
    };
  if (facts.turn === "prompted") return works("turn");
  if (facts.turn === "running") return aside ? null : works("turn");
  if (facts.turn !== "ended") return null;
  if (facts.word !== null)
    return {
      column: facts.word.kind === "DONE" ? "agent_done" : "needs_input",
      reason: facts.word.reason === "" ? undefined : facts.word.reason,
      kind: "status_word",
    };
  if (aside) return null;
  if (facts.pending !== null) return works("pending_work");
  if (facts.idle)
    return {
      column: "needs_input",
      reason: facts.endedReason,
      kind: "turn_ended",
    };
  return null;
}
