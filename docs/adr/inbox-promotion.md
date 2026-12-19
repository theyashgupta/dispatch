# Keep Inbox promotion separate from board order

Status: accepted

## Context

New Linear tickets land in the Inbox.
The board uses `COLUMNS` for display and drop targets.

## Decision

Exclude the Inbox from `COLUMNS`.
Set `promotedAt` on each manual promotion to To Do.
Keep it on demotion and session start.
Leave it absent for cards that never had a promotion.

## Consequences

Only the To Do sort uses the timestamp to put promoted cards first.
A new promotion replaces the previous time.

Code: `src/shared/types.ts` (`Column`, `Card.promotedAt`).
