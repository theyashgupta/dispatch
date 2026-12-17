import type { CardNotice } from "../../../../shared/types.js";
import type { ColumnDecision } from "./decide-column.js";

const TASK_NOTIFICATION = "<task-notification>";

/**
 * Build the notice of one move and mark it when it repeats the last notice of the card.
 *
 * @remarks The text of a turn that ended with no status word changes each turn, so only its kind counts.
 */
export function noticeOf(
  last: CardNotice | undefined,
  decision: ColumnDecision,
): CardNotice {
  const key =
    decision.kind === "turn_ended"
      ? decision.kind
      : `${decision.kind} ${decision.column} ${decision.reason ?? ""}`;
  return last?.key === key ? { key, repeat: true } : { key };
}

/** Tell whether a submitted prompt is a reply of the user and not the report of a background task. */
export function isUserReply(prompt: string | undefined): boolean {
  return prompt?.trimStart().startsWith(TASK_NOTIFICATION) !== true;
}
