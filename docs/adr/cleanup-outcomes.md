# Count terminal cleanup outcomes across sessions

Status: accepted

## Context

Two attempts can produce the same warning.
A forced attempt clears the block before teardown ends.
A manual attempt can finish on an inactive session.

## Decision

Check moves inside the queue.
Return a refusal and throw it after the queue resolves because the queue catches errors.
Keep the marker key so the watcher cannot undo a drag.
Schedule each session only on entry to Done.
A repeated move or a delay change must preserve the deadline.
Clear all deadlines on departure to protect live work.
Skip the whole card during a start.
If only the card has a due time, pass an undefined session ID and log once per process.
An invented ID would cause cleanup to refuse the request.
Share the manual and automatic guard.
Clear the schedule before dispatch to prevent a second run.
Restore it for the next tick if a start interrupts dispatch while the card stays in Done.

Keep the terminal and token on a preflight error.
After teardown, clear them even on failure.
Keep the warning and workspace path because files can remain.
On success, clear session fields and release the token before removal.
Check active ownership before the pointer changes.
Keep the branch and marker.

Scan before entering the queue to avoid idle writes and broadcasts.
Repeat the scan inside the queue.
Skip cards outside Done and cards with a start or cleanup in progress.
Removal during teardown can discard the result.
Prune only after the cleanup delay and only with a valid update time.
Keep records with a terminal, workspace path or conversation ID for recovery.
Clear the projection before removal so boot repair cannot recreate the record.
After pruning, copy the new active session's cleanup fields to the card.

Increment the session and card counters at `recordCleanupBlocked`, `noteCleanupWarning`, `recordCleanupWarning` and `finishCleanup`.
Never reset the card counter on teardown.
Mirror only the active session's warning, block and due time.
Derive `cleaningUp` from the live guard and omit it when idle.
Keep the guard on the card for the entire manual cleanup.
Process sessions in sequence.
Read the card and sessions again before each attempt because the card can leave Done or the scheduler can remove a session.
Handle each failure separately.

Run automatic cleanup in sequence to limit disk and subprocess load.
Use the card guard across sibling sessions.
Check the session again after clearing its deadline because another cleanup can remove it.
Do not force automatic cleanup.
A dirty refusal ends the attempt without a retry.
The minute interval matches the smallest visible countdown.
Limit the test override to a minimum of 250 ms to prevent continuous scans.
Stop ttyd before tmux.
Remove worktrees before the workspace folder.
Prune last and keep branches.
Treat a missing worktree as clean.
Treat a failed status probe as an error.

A stale frame can arrive before cleanup starts.
Wait for a change to `cleanupAttempt` and for `cleaningUp` to clear.
The first signal proves an outcome.
The second covers all sessions.
One dirty session blocks cleanup of the card.
Give the block priority over a warning because confirmation discards uncommitted work.

## Consequences

The client can reset its busy state and show the result for any session.
A refusal leaves tmux, ttyd and the worktrees intact.
Send only repository names and porcelain line counts for dirty worktrees.
Clear the block at the next attempt or on completion.

Code: `src/shared/types.ts` (`Card.cleanupAttempt`, `Card.cleanupBlocked`, `Card.cleanupWarning`, `Card.cleaningUp`, `Session.cleanupAttempt`),
`src/server/store/board.store.ts` (`setCleanupDelayDays`, `isCleaningUp`, `endCleanup`, `sessionsDueForCleanup`, `moveCardManual`, `recordCleanupWarning`, `finishCleanup`, `stalePrunableSessions`, `pruneStaleWarnedSessions`, `recordCleanupBlocked`, `clearCleanupDue`, `restoreCleanupDue`, `noteCleanupWarning`),
`src/server/routes/cards.route.ts` (`runCleanupFanOut`),
`src/server/services/orchestration/cleanup-scheduler.ts` (`runDueCleanups`),
`src/web/modules/card-actions/domain/cleanup-feedback.ts` (`cleanupAttemptEnded`, `cleanupOutcomeCopy`),
`src/web/modules/card-actions/domain/cleanup-plan.ts` (`cleanupPlan`).
