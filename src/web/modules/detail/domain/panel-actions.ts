import type { Card } from "../../../../shared/types.js";
import { isDemoteEligible } from "../../../../shared/demote-eligibility.js";
import { isResetEligible } from "../../../../shared/reset-eligibility.js";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";

export type MoreMenuItemId =
  | "park"
  | "resume"
  | "chat"
  | "inbox"
  | "sync"
  | "unwind"
  | "board"
  | "cleanup"
  | "reset";

/**
 * The More menu items that apply to a card, in menu order.
 *
 * @remarks Clean up now and Reset sit last, after a separator, so a destructive action never leads the header.
 */
export function moreMenuItems(
  card: Card,
  handlers: {
    unwind: boolean;
    reset: boolean;
    cleanup: boolean;
    moveBoard?: boolean;
    openChat?: boolean;
    park?: boolean;
    resume?: boolean;
  },
): MoreMenuItemId[] {
  const items: MoreMenuItemId[] = [];
  if (handlers.openChat === true && !hasLiveSession(card)) items.push("chat");
  if (
    !isStreamCard(card) &&
    !card.paused &&
    !card.provisioningStep &&
    !card.cleaningUp &&
    card.groupId == null
  ) {
    if (
      handlers.park &&
      card.column !== "in_progress" &&
      card.state === "idle" &&
      hasLiveSession(card)
    )
      items.push("park");
    if (
      handlers.resume &&
      card.state === "released" &&
      card.activeSessionId != null
    )
      items.push("resume");
  }
  if (card.column === "todo" && isDemoteEligible(card)) items.push("inbox");
  if (card.source === "local") items.push("sync");
  const unwindIdentifier =
    card.source === "group" ? card.identifier : card.groupId;
  if (unwindIdentifier != null && handlers.unwind) items.push("unwind");
  if (handlers.moveBoard === true && (card.source ?? "linear") !== "linear") {
    items.push("board");
  }
  if (awaitsCleanup(card) && handlers.cleanup) items.push("cleanup");
  if (isResetEligible(card) && handlers.reset) items.push("reset");
  return items;
}

/**
 * Why Move to board is off for a card, or null when the card can move.
 *
 * @remarks The server stays the final check: it also refuses a card that other cards are blocked by.
 */
export function moveBoardBlock(
  card: Pick<Card, "source" | "groupId" | "provisioningStep" | "blockedBy">,
): string | null {
  if ((card.source ?? "linear") === "linear") {
    return "A Linear ticket stays on the board of its team.";
  }
  if (card.source === "group" || card.groupId != null) {
    return "Unwind the group first.";
  }
  if (card.provisioningStep != null) {
    return "Wait until the session has started.";
  }
  if ((card.blockedBy?.length ?? 0) > 0) {
    return "Remove the blocked-by links first.";
  }
  return null;
}

/** The open boards a card can move to: every board that is not archived and not the card's board. */
export function moveBoardTargets<B extends { key: string; archived: boolean }>(
  boards: readonly B[],
  current: string,
): B[] {
  return boards.filter((board) => !board.archived && board.key !== current);
}

/**
 * The "Moved from" line of a moved card, oldest id first, or null for a card that never moved.
 *
 * @remarks A session started before the move keeps its tmux name, folder and branch, and the
 * folder name is the branch name, so the line names them for a card whose folder has an old name.
 */
export function movedFromText(
  card: Pick<Card, "formerIdentifiers" | "identifier" | "workspacePath">,
): string | null {
  const ids = card.formerIdentifiers ?? [];
  if (ids.length === 0) return null;
  const moved = `Moved from ${ids.join(", ")}.`;
  const kept = card.workspacePath?.split("/").filter(Boolean).at(-1);
  if (
    kept === undefined ||
    kept.startsWith(`${card.identifier}-`) ||
    kept === card.identifier
  )
    return moved;
  return `${moved} The session, folder and branch keep the name ${kept}.`;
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
