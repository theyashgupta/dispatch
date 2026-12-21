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
Trim the query before any scan.
Enforce `SEARCH_QUERY_MIN` and `SEARCH_QUERY_MAX` to limit scan and response costs.
These bounds protect against denial of service.
They do not prevent injection.
The query goes only to `String.includes`.
It never reaches SQL, a shell or a template.
Keep the full store scan synchronous because it runs in memory.

Return HTTP 400 for an unknown card ID, as the move and start routes do.
Do not extend the exception for `sync-linear` to this route.
Pass the full card and each member through `redactCard`.
Never duplicate the `hookToken` removal in the route.

Create a placeholder only when the user opens a result.
Keep the panel in its loading state until the full card arrives.

## Consequences

The search response needs no sensitive card fields.
The detail response keeps the same redaction rules as `store.snapshot()`.
The panel must hide placeholder values and prevent actions on them.

Code: `src/shared/search.ts` (`CardSearchResult`, `SEARCH_QUERY_MAX`),
`src/shared/search-stub.ts` (`stubToCard`) and
`src/shared/pinned-card.ts` (`actionablePinnedCard`, `actionablePinnedMembers`),
`src/server/store/board.store.ts` (`searchCards`),
`src/server/routes/board.route.ts` (`getSearch`) and
`src/server/routes/cards.route.ts` (`getCardById`).
