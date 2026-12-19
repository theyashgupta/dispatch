# Keep search results separate from full cards

Status: accepted

## Context

A search can find a card outside the current board window.
A partial card can include a hook token or a description.
The detail panel needs the full card before it can offer actions.

## Decision

Scan the parsed cards in memory because the database stores JSON.
Exclude group members because users cannot open them separately.
Count all matches before the result limit.

Return only the ID, identifier, title and column for each match.
Limit query length to bound the cost of a scan.
Create a placeholder only when the user opens a result.
Keep the panel in its loading state until the full card arrives.

## Consequences

The search response needs no sensitive card fields.
The panel must hide placeholder values and prevent actions on them.

Code: `src/shared/search.ts` (`CardSearchResult`, `SEARCH_QUERY_MAX`),
`src/shared/search-stub.ts` (`stubToCard`) and
`src/shared/pinned-card.ts` (`actionablePinnedCard`, `actionablePinnedMembers`),
`src/server/store/board.store.ts` (`searchCards`).
