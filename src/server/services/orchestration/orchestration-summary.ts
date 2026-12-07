import type { BoardKey, OrchestrationSummary } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { runningLoops } from "./boards.js";
import { groupCost } from "./group-cost.js";

/**
 * The summary of one board: the concurrency cap, the running loops and the cost of each group.
 *
 * @remarks A group card shows when it has loop progress or a session and is not in Done, and carries its identifier so the page needs no card lookup.
 */
export function orchestrationSummary(board: BoardKey): OrchestrationSummary {
  const stored = store.getBoard(board);
  const budget = stored?.policy.budgetPerGroup ?? null;
  return {
    concurrencyCap: stored?.policy.concurrencyCap ?? null,
    runningLoops: runningLoops(board),
    groups: store
      .listCards(board)
      .filter(
        (card) =>
          card.source === "group" &&
          card.column !== "done" &&
          (card.loopProgress != null || (card.sessions?.length ?? 0) > 0),
      )
      .map((card) => ({
        cardId: card.id,
        groupId: card.identifier,
        cost: groupCost(card),
        budget,
      })),
  };
}
