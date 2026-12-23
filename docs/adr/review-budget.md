# Enforce the review budget across processes

Status: accepted

## Context

The CLI checks cost between responses.
A process can start during a run.
The chat can change the model during a turn.
A restart can lose the result frame.

## Decision

Limit each response at the highest rate.
Give each process the remaining run budget.
Refuse a capped run even if the local count shows credit.
Refuse an unavailable account.
Keep the provisional upper bound in memory for one run.
Include a result pending its record write in the count.
Interrupt at the cap.
Count only the result if it arrives.
If the wait expires, stop the child before counting the estimate.
Reduce the run cost base and mark the time to prevent a second count.
Cap a run that reaches its limit at turn end.
Stop the child because another message could buy one more response.
Hold the run lock when raising the cap.
Stop the child so the next launch uses the new limit.

A tmux review has no stored conversation ID.
When chat starts at zero, set the base to the negative of the previous cost.
After a restart, check usage counts because the review can edit its transcript.
Skip future entries to prevent repeated counts.
Record the time before adjusting the base.
Store the CLI total covered by the session cost in `childTotal` for resume.
Write both values together so that after a failed session cost write, the charge is counted only when a later result of the same conversation arrives.
After a server restart it can be counted twice.

## Consequences

A late result cannot count the same turn twice.
A crash between the time and cost writes can lose a turn.

Code: `src/server/services/orchestration/pr-review-session.ts` (`reviewMaxOutputTokens`, `onReviewUsage`, `capStopTimedOut`, `addReviewCost`, `capReview`, `reviewStreamLaunch`, `leaveTmux`, `setCap`, `transcriptCostSince`, `recountLostTurn`).
