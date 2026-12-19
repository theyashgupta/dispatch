# Store board metadata in one JSON row

Status: accepted

## Context

Board fields change over time.
Older rows can lack counters and a schema version.

## Decision

Take the highest counter from legacy fields and the map.
New boards share a counter for groups and tickets.
Check keys and existing IDs in the queue because older builds can lose counters.
Keep counters after deletion to prevent reuse.
Rebuild aliases after mutations for moved cards only.
Use the returned card ID for actions on an old identifier.

Keep the default board's folders in configuration and the global workspace list.
Limit patches to editable fields so null values cannot break later saves.
Move history in the same transaction as the card so deletion of the old board preserves it.
Refuse deletion if the set of cards differs from the preview.

Keep transient fields in memory.
Store persistent fields together in the metadata row.
Default missing counters to zero.
Allocate local and group IDs separately inside the store queue.
Record the migration version so a later boot can skip completed work.

## Consequences

Concurrent creates cannot allocate the same local ID.
New metadata fields do not require new columns.

Code: `src/server/store/board-db.ts` (`toMeta`),
`src/server/store/board.store.ts` (`seedIdentifierCounters`, `groupPrefix`, `rebuildAliases`, `createBoard`, `updateBoard`, `moveCardToBoard`, `deleteBoard`).
