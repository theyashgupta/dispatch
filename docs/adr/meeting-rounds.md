# Apply meeting source settings in order

Status: accepted

## Context

Overlapping writes can leave the source on without a timer or start a round after disable.
The child wrapper cannot distinguish timeout from cancellation.

## Decision

Apply settings in arrival order.
Clear the cursor on a window change.
Cancel the timer and stop the active round on disable.
Give the round its own 300 second timeout reason.
Include the interval between children in the shutdown check.
Resume 30 minutes before a recent success.
Use the whole window for an old, absent or future cursor.

## Consequences

The next round can read late notes and the full interval after a window change.

Code: `src/server/modules/meetings/granola-round.service.ts` (`runRound`, `applyGranolaSettings`),
`src/server/modules/meetings/utils/granola-actions.ts` (`roundSince`).
