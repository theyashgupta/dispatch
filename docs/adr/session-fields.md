# Keep session identity independent of terminal state

Status: accepted

## Context

A terminal can change its name or restart.
A branch can survive its session.
A write to the active session can overwrite another session's fields if the store uses the same patch for both.

## Decision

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
Resume uses the latest `lastActiveAt` without `missingAt`.
Omit the ID if no entry qualifies.
Send the ID without the conversation history.

Code: `src/shared/types.ts` (`Session.id`, `Session.claudeAccountId`, `Session.claudeSessions`, `Session.claudeSessionId`, `Card.workspace`, `Card.nextSessionOrdinal`, `Card.claudeAccountId`, `SessionSummary.ordinal`).
