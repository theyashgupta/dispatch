import {
  CONTINUE_LEADS,
  RESUME_PROBE_LINE,
} from "../../../../shared/dispatch-lines.js";
import type { CardNotice } from "../../../../shared/types.js";
import type { ColumnDecision } from "./decide-column.js";

const TASK_NOTIFICATION = "<task-notification>";
const PROMPT_PREFIX_LENGTH = 64;
const SUPERVISOR_LEADS = [
  ...Object.values(CONTINUE_LEADS),
  RESUME_PROBE_LINE,
].map((lead) => lead.slice(0, PROMPT_PREFIX_LENGTH));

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
      : `${decision.kind} ${decision.column} ${(decision.reason ?? "").replace(/[\s*_`~]+/g, "")}`;
  return last?.key === key ? { key, repeat: true } : { key };
}

/**
 * Tell whether a submitted prompt is a reply of the user and not a report or a supervisor prompt.
 *
 * @remarks The route passes only the first 64 characters of the prompt, so each lead is cut to the
 * same length before the compare.
 */
export function isUserReply(prompt: string | undefined): boolean {
  const head = prompt?.trimStart();
  if (head === undefined) return true;
  return !(
    head.startsWith(TASK_NOTIFICATION) ||
    SUPERVISOR_LEADS.some((lead) => head.startsWith(lead))
  );
}
