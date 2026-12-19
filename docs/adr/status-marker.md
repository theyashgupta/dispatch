# Ignore marker repeats after a pane repaint

Status: accepted

## Context

A repaint or a line wrap can show the same status marker again.

## Decision

Clear only the target session's key.
Restore the previous key after a permission dialog so visible text cannot fire again.

Use the kind, one space and the reason as the key.
Clear the key when the text leaves the pane and the card leaves the attention columns.

## Consequences

A new copy of the same marker can then trigger another event.

Code: `src/shared/types.ts` (`Card.lastMarker`, `Session.lastMarker`),
`src/server/store/board.store.ts` (`clearLastMarker`).
