# Protect live work during board removal

Status: accepted

## Context

An archived group can name a live card on another board.
The dirty check covers only known worktrees.

## Decision

Mark the board in the same tick as the request.
Hold the board and group cleanup marks throughout deletion.
Keep attachments for live IDs.
Remove folders only on request.
Check all folders before the first removal.
Keep repositories, session folders and their parents.
Keep folders with unknown Git entries.

## Consequences

A later refusal retains the board and cards.
It cannot restore folders that removal already deleted.

Code: `src/server/services/orchestration/board-delete.ts` (`deleteBoard`, `removeAttachments`, `removableWorkspaces`, `isRemovable`),
`src/server/services/orchestration/boards.ts` (`whileBoardDeleting`).
