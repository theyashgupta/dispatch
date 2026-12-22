# Order card status reports

Status: accepted

## Context

Each report reads the live column.
A prompt can miss a move if the previous turn still has a write in the queue.

## Decision

Run reports in order.
Change the facts before the first wait.
Cancel the idle check before the first store write.
Keep a blocked turn in place when the user queues a prompt.

Store `turnStartedAt` on the session when a prompt starts a turn, including a background wake.
Clear `turnEndedAt` in the same write.
Stop and StopFailure remove the start. A Stop with pending work leaves both times absent.
An idle, lost, released or stopped state also clears the start.
Chat ignores a start during a permission prompt or after a newer main transcript turn end, context clear or user stop.

Move on tool completion only if a dialog closed or work resumed after a turn end.
Clear the pause notice after the move.
Keep a permission wait from another writer in effect.
Give a status word priority over pending work.
Start the idle check for two empty lists.
Keep the column for a missing list.
Keep a supervisor stop across a turn end without a word.
Let the watchdog decide the column after a background agent stops.

## Consequences

A manual move during a turn can stand.
The next dialog can send a new notice.

Code: `src/server/modules/card-status/card-status.service.ts` (`inOrder`, `toolFinished`, `turnEnded`, `turnRuns`, `sessionActive`, `turnStarted`, `move`).
