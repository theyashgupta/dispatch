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

Allow parent folders on the default board.
Require a Git entry on other boards.
Check fields in form order before writing.
Check the name, explicit key, workspace root, session folder and repositories first.
Then check board keys, Linear team keys and team keys on other boards.
For a derived key, retry up to three times on a conflict.
Allow an explicit key to use an existing default folder.
Create the folder just before the store write.
On refusal remove only the folder from this attempt.
Skip an unchanged default session folder because it can be a fallback that does not yet exist.
Check a new repository separately so a stale entry cannot block it.

## Consequences

Concurrent creates cannot allocate the same local ID.
New metadata fields do not require new columns.

Code: `src/server/store/board-db.ts` (`toMeta`),
`src/server/store/board.store.ts` (`seedIdentifierCounters`, `groupPrefix`, `rebuildAliases`, `createBoard`, `updateBoard`, `moveCardToBoard`, `deleteBoard`),
`src/server/services/orchestration/boards.ts` (`viewOf`, `isBoardRepository`, `createBoard`, `updateBoard`).
