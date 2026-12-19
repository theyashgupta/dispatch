# Count terminal cleanup outcomes across sessions

Status: accepted

## Context

Two attempts can produce the same warning.
A forced attempt clears the block before teardown ends.
A manual attempt can finish on an inactive session.

## Decision

Increment the session and card counters at `recordCleanupBlocked`, `noteCleanupWarning`, `recordCleanupWarning` and `finishCleanup`.
Never reset the card counter on teardown.
Mirror only the active session's warning, block and due time.
Derive `cleaningUp` from the live guard and omit it when idle.

## Consequences

The client can reset its busy state and show the result for any session.
A refusal leaves tmux, ttyd and the worktrees intact.
Send only repository names and porcelain line counts for dirty worktrees.
Clear the block at the next attempt or on completion.

Code: `src/shared/types.ts` (`Card.cleanupAttempt`, `Card.cleanupBlocked`, `Card.cleanupWarning`, `Card.cleaningUp`, `Session.cleanupAttempt`).
