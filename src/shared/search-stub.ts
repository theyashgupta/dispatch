import type { BoardKey, Card } from "./types.js";
import type { CardSearchResult } from "./search.js";

/** Widens a search hit into a placeholder `Card` so detail opens at once. See docs/adr/card-search-results.md. */
export function stubToCard(stub: CardSearchResult, boardKey: BoardKey): Card {
  return {
    id: stub.id,
    boardKey,
    identifier: stub.identifier,
    title: stub.title,
    column: stub.column,
    issueId: "",
    description: null,
    priority: 0,
    updatedAt: new Date(0).toISOString(),
  };
}
