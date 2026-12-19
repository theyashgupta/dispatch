# Recover the board only after a corruption check

Status: accepted

## Context

A permission error or a full disk does not prove corruption.
Opening the file alone can miss damage.

## Decision

Run the integrity check inside the open guard.
Recover only for SQLite corruption, an invalid database or a failed integrity result.
Propagate other open errors without changing files.
Quarantine the primary and remove stale log files.
Test backups read-only from newest to oldest.
Restore the first clean copy.
Warn on recovery or creation of an empty replacement.

## Consequences

Health checks and uninstall reads must never create or repair a database.
A missing file is normal on first use or after removal.
Skip only the bad row when reading workspaces so other worktrees stay visible.
Leave path construction to the service.

Code: `src/server/store/board-db.ts` (`opensClean`, `probeStorageHealth`, `readWorkspaceRegistry`, `quarantineAndRecover`, `connect`).
