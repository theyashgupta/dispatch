import type { Card } from "../../../../shared/types.js";
import { isDemoteEligible } from "../../../../shared/demote-eligibility.js";
import { isResetEligible } from "../../../../shared/reset-eligibility.js";

export type MoreMenuItemId = "inbox" | "sync" | "unwind" | "cleanup" | "reset";

/**
 * The More menu items that apply to a card, in menu order.
 *
 * @remarks Clean up now and Reset sit last, after a separator, so a destructive action never leads the header.
 */
export function moreMenuItems(
  card: Card,
  handlers: { unwind: boolean; reset: boolean; cleanup: boolean },
): MoreMenuItemId[] {
  const items: MoreMenuItemId[] = [];
  if (card.column === "todo" && isDemoteEligible(card)) items.push("inbox");
  if (card.source === "local") items.push("sync");
  const unwindIdentifier =
    card.source === "group" ? card.identifier : card.groupId;
  if (unwindIdentifier != null && handlers.unwind) items.push("unwind");
  if (awaitsCleanup(card) && handlers.cleanup) items.push("cleanup");
  if (isResetEligible(card) && handlers.reset) items.push("reset");
  return items;
}

/** Whether a Done card still holds a session or workspace for Clean up now to remove. */
export function awaitsCleanup(
  card: Pick<Card, "column" | "tmuxSession" | "workspacePath">,
): boolean {
  return (
    card.column === "done" &&
    (card.tmuxSession != null || card.workspacePath != null)
  );
}

/**
 * Whether the header shows Start: a To Do card with a start handler and no start error.
 *
 * @remarks A card with a start error offers Retry in its error block, so the view keeps one start action.
 */
export function showStartButton(
  card: Pick<Card, "column" | "startError">,
  hasHandler: boolean,
): boolean {
  return card.column === "todo" && card.startError == null && hasHandler;
}

/** Whether the start error block offers Retry: an error and no start in flight. */
export function showStartRetry(
  card: Pick<Card, "startError" | "provisioningStep">,
): boolean {
  return card.startError != null && card.provisioningStep == null;
}
