# Keep Inbox promotion separate from board order

Status: accepted

## Context

New Linear tickets land in the Inbox.
The board uses `COLUMNS` for display and drop targets.

## Decision

Sort promoted cards by the latest promotion first.
An update time alone breaks ties only within one priority.
Use priority and then update time for cards without a promotion.
Give a new local ticket a promotion time so the user sees it at the top.

Exclude the Inbox from `COLUMNS`.
Set `promotedAt` on each manual promotion to To Do.
Keep it on demotion and session start.
Leave it absent for cards that never had a promotion.

## Consequences

Only the To Do sort uses the timestamp to put promoted cards first.
A new promotion replaces the previous time.

Code: `src/shared/types.ts` (`Column`, `Card.promotedAt`),
`src/server/store/board.store.ts` (`compareTodoOrder`, `createLocalCard`).
