# Resume stopped processes before cleanup

Status: accepted

## Context

Stopped processes ignore hangup and termination signals until they continue.
A stopped child can outlive tmux and hold memory.

## Decision

Write the pause mark under the card lock before sending signals.
A session exit can then release the recorded processes.
Remove the mark if the signal fails or stops nothing.
Before a kill, continue the live tree and then the recorded processes.
The list includes children that now belong to PID 1.
Do not let a failed signal or missing pane prevent the kill.
Send a hangup to a continued orphan only if it predates the pause.
A younger process can have a reused ID.

On unpause, continue recorded processes first in case tmux or process lookup fails.
Clear the mark even for a missing pane.
Only a whole tree pause can leave the terminal in cooked mode.
Its list starts with the shell and then the job.
If the list lacks a second entry, treat a non-shell owner as the job.
Send no input when the job owns the terminal.
Keep the mark if another command owns it.

## Consequences

Only a whole tree pause needs the terminal check, foreground command and resume probe.

Code: `src/server/services/orchestration/pause-card.ts` (`continueSession`, `continueOrphans`, `releasePausedPids`, `pauseCard`, `foreground`, `unpauseCard`).
