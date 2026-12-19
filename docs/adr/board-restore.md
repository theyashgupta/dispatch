# Keep a separate copy before board migration

Status: accepted

## Context

Five rotations can remove a backup.
A concurrent reader can block a checkpoint.
The main database file can lack committed changes in the write ahead log.
Dispatch 4.2 directs users to the pre-v3 file.

## Decision

Use `VACUUM INTO` for a consistent snapshot.
Keep the original pre-v3 snapshot outside rotation.
Before the boards migration, write the rollback copy first.
Keep an existing copy if the boards table already exists.
Point pre-v3 to the fresh copy and preserve the first older file.
Stop startup if the boards copy or transaction fails.

## Consequences

The older restore instructions refer to the board before migration.
Failure to update the legacy file only logs a warning because the rollback copy already exists.
A forced rotating backup skips only the time check.
A rotating backup failure does not stop a primary write.

Code: `src/server/store/board-db.ts` (`backupTick`, `snapshotPreV3`, `pointLegacyRestoreAtCopy`, `migrateToBoards`).
