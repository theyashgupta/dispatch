# Store board metadata in one JSON row

Status: accepted

## Context

Board fields change over time.
Older rows can lack counters and a schema version.

## Decision

Keep transient fields in memory.
Store persistent fields together in the metadata row.
Default missing counters to zero.
Allocate local and group IDs separately inside the store queue.
Record the migration version so a later boot can skip completed work.

## Consequences

Concurrent creates cannot allocate the same local ID.
New metadata fields do not require new columns.

Code: `src/server/store/board-db.ts` (`toMeta`).
