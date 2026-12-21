# Track pane changes separately for each session

Status: accepted

## Context

A resize can wrap output again without a reply.
A detach can change only the height.
A single repaint can hide a marker.

## Decision

Compare lines that start with the agent bullet.
Take a new baseline when either dimension changes.
Skip the baseline when geometry is unavailable.
Require two consecutive changes from the baseline before moving a card back.
Require two consecutive scans without a marker before clearing its key outside attention columns.
Keep a separate view for the activity dot.
Set it on first sight without firing.
Update it on the first difference.
Let the caller supply timestamps so replay stays deterministic.

## Consequences

One repaint cannot move the card.
A false dot clears on the next panel open.
Log a capture failure once without pane text.
Reset the warning and count on success.
Three consecutive failures can mark even a stalled session as lost.
Check every session on a card before removing its ttyd.

Code: `src/server/adapters/markers/watcher.ts` (`reapDeadSessions`).
