# Schedule the next scan after each tick

Status: accepted

## Context

A fixed interval can start a second scan while a slow scan still runs.
Artifact detection must run even if Linear has no configuration or fails.

## Decision

Start each loop immediately.
Run artifact detection on its own timer.
In the pane watcher, scan every live session on each card in sequence.
Then reap dead sessions.
Pass the status channel to the watcher at startup because adapters must not import the service configuration holder.
Apply the channel rules to markers, column changes and activity dots.
Check for dead sessions after capture failures on every channel.
Reap orphaned ttyd processes on every channel.

Catch errors on each tick.
Schedule the next tick with `setTimeout` when the current tick ends.
Call `unref` on the timer.

## Consequences

One failure cannot stop the loop.
The timer cannot keep the process alive.
Each live session gets a scan even when another session is active on its card.

Code: `src/server/adapters/artifact-detect.ts` (`startArtifactDetectionLoop`) and `src/server/adapters/markers/watcher.ts` (`startMarkerWatcher`).
