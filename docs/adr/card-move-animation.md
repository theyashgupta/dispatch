# Animate card moves across columns

Status: accepted

## Context

A card leaves one column and mounts in another.
A drop clears the drag flag in the same commit.
An asynchronous cache update can show the card in its old column.

## Decision

Write the move to the cache synchronously.
Keep the first rectangle in a module map across mounts.
Clear the map past the size limit to release entries for deleted cards.
Mark pointer drops before the next mount to prevent a second animation.
Expire old marks and rectangles because a move can fail to commit.
Read the next rectangle only for an animation.
Read `offsetHeight` between writes so the browser does not combine them.
Restore the previous transition before another animation reads it.
Restore on the transition event or on timeout.

## Consequences

Reduced motion can suppress the event.
The timeout still restores the transition.
Clearing the map can skip one animation.

Code: `src/web/modules/board/domain/card-move-flip.ts` (`cardMoveFlipDelta`),
`src/web/modules/board/hooks/card-move-flip.ts` (`suppressCardMoveFlip`, `recordCardMoveRect`, `playCardMoveFlip`),
`src/web/modules/board/queries/board-queries.ts` (`moveCardMutationOptions`).
