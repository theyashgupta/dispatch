# Check session evidence before moving a card

Status: accepted

## Context

A tool can start another Claude process in the same tree.
A hook can change the facts during a read.

## Decision

Watch only the active session.
Skip lost cards that the supervisor resumes to avoid an early notice.
Select the listed process nearest the pane.
Read the pane and shell prompt only if the list has no entry.
Treat a failed read as unknown.
Check for a dead process, an open dialog, the session list, the last hook event and terminal text in that order.
Never infer idle from terminal text alone.
Read the facts counter first.
Use one counter across sessions so a new entry cannot reuse an old value.
Require two ticks.
Measure sleep from the end of the previous tick.
Schedule the next tick after the current one ends.
Keep failures separate for each session.
Use one timer for all boards.

## Consequences

One slow tick cannot overlap the next tick.
Discard a verdict if facts change, the idle check runs, a dialog waits or the session loses active status.
An idle list rules out a running shell.

Code: `src/server/modules/card-status/card-watchdog.service.ts` (`watchedSessions`, `verdictFor`, `runWatchdogTick`, `startCardWatchdog`, `nearestEntry`),
`src/server/modules/card-status/utils/watch-verdict.ts` (`verdictOf`),
`src/server/modules/card-status/card-status.service.ts` (`sessionObserved`, `nextSeq`).
