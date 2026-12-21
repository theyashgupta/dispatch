# Validate card changes inside the store writer

Status: accepted

## Context

A start can hold a card before its session appears.
Work can end while a drag waits for the writer.

## Decision

Validate manual moves in the queued mutation.
Check session identity again before recording a pause.
Pass the failed mark to a rollback so a delayed failure cannot undo a newer pause.
Publish the session and column together.
Preserve attachment history on reuse.
Detach sessions in the reset mutation.
Keep their identities until the write succeeds.
Discard the previous work before a replacement uses the same ID.
A start can take the card while an idle move waits for the writer.

## Consequences

Readers cannot see a partial start.
A stale check cannot authorize a move.

Code: `src/server/modules/card-status/card-status.service.ts` (`requestManualMove`, `resetCardStatus`, `forgetEndedProcess`, `settleCard`),
`src/server/modules/card-status/data/card-status.repository.ts` (`recordPause`, `releasePause`, `recordStart`, `clearCard`, `writeManualMove`, `recordAttachment`, `startInFlight`).
