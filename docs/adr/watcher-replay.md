# Replay the watcher guards before the scan

Status: accepted

## Context

The scan function alone can report a false change when the watcher would skip a tick.

## Decision

Skip the scan for a To Do card or a recap overlay.
Keep every session map unchanged for that tick.
Start the probe with `NaN` dimensions.
Use the fixture dimensions only when `paneNeedsSize` requests them.
Use `NaN` for a session that disappears before the size check.
Compare the decision and next state at every tick.

## Consequences

A change to the size check can change the recorded decision.
The fixtures cannot represent capture failures, dead session detection or removal of dead sessions.
Mismatch reports omit pane text, marker reasons and state values.

Code: `scripts/replay-watcher.ts` (`replay`, `geometry`, `check`).
