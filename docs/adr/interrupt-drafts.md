# Recover unsent text after an interrupt

Status: accepted

## Context

The first stop waits for the turn end.
A second stop can send a duplicate key or control line.

## Decision

Allow one interrupt per owner.
Hold the busy lock while stopping the stream.
Check the transcript after the turn ends.
Return the typed message only if it matches the last real user line and Claude did no work.
A null value identifies a system send.
For empty text require matching paths and image digests.
Append the dropped messages in queue order.

## Consequences

On timeout return only the dropped queue.
Keep the current turn visible.

Code: `src/server/modules/interrupt/interrupt.service.ts` (`givenBack`, `interruptStreamOwner`, `once`).
