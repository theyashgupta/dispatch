# Keep session identity independent of terminal state

Status: accepted

## Context

A terminal can change its name or restart.
A branch can survive its session.
A write to the active session can overwrite another session's fields if the store uses the same patch for both.

## Decision

Compare workspace values by content because storage returns separate copies.
Treat null and absent fields alike.
Check for migration work before taking snapshots.
An older build can drop the version.
Skip existing session arrays to preserve IDs.
Create one session only if the card has session data.
Use record times for a legacy conversation with no history.

For Resume, use the latest start time or creation time if the start time is absent.
Use the last entry on a tie.
A late event can change activity but cannot change start order.
Limit activity writes because each write saves and sends the board.
A start always updates the order and clears the missing flag.

Read the parent's own branch during reservation so the caller needs no second lookup.
Promote the reserved session in the same step as the successful start.
Reattachment already targets the active session.
Update the branch mirror only for the active session after promotion.
Clear only the pending account that the start read.
On failure, remove only the named reservation and keep the next ordinal.
A failed start can leave a branch behind.

Scan all live sessions without changing the returned records.
If only the card names a terminal, use its fields and log once per card per process.
Include pull request results to avoid repeated broadcasts.
Use the unresolved active ID or an empty string so loss recovery cannot clear another session.
Clear the dead session's marker because the watcher cannot clear it later.
Otherwise a dead session can block a sibling's return to work.
Select a live sibling before reporting loss.
Report loss once when none survive or when the card loses its paused session.
Keep card contents out of logs.

Assign a UUID once.
Never reuse a branch suffix.
Start at 2 if the card has no counter.
Save absolute repository paths at start so resume, restart and cleanup need no registry lookup.
Keep the branch, hook time, marker, cleanup state, pull requests and parent outside the six fields that `setActiveSession` writes.
Use the session's account for resume.
Derive the card account at `redactCard` only.
Number summaries from 1 in ascending order of session creation time.
Send only the workspace folder name in the summary.
Older sessions can lack an account ID.

## Consequences

A count of current sessions could select a surviving branch and attach to it.
Keep one conversation per hook session ID in creation order.
Use the first and latest hook times for creation and activity.
Record the time of the failed resume when the conversation file is missing.
Append a conversation on `/clear` and retain earlier entries.
Skip entries with `missingAt` on Resume.
Omit the ID if no entry qualifies.
Send the ID without the conversation history.

Code: `src/shared/types.ts` (`Session.id`, `Session.claudeAccountId`, `Session.claudeSessions`, `Session.claudeSessionId`, `Card.workspace`, `Card.nextSessionOrdinal`, `Card.claudeAccountId`, `SessionSummary.ordinal`),
`src/server/store/board.store.ts` (`projectionDrifted`, `needsSessionEntityMigration`, `migrateCardsToSessionEntity`, `migrateClaudeSessionNodes`, `attachExistingSession`, `markSessionLost`, `rollbackReservedSession`, `sessionsWithTmux`, `completeStart`),
`src/server/store/claude-sessions.ts` (`latestClaudeSession`, `touchClaudeSession`, `startClaudeSession`).
