# Apply terminal zoom in discrete steps

Status: accepted

## Context

A zoom change clears the width cache and can cause a full tmux repaint.
Frequent changes can saturate a tunnel.
Below about six pixels, cell width rounding causes visible drift.

## Decision

Use one storage key per origin across sessions.
Snap positive finite values to the nearest step to preserve the preference within the allowed range.
Restore the level before the first gesture and the first fit.
Multiply the unscaled appearance size to avoid cumulative changes.
Set the chip label at startup because a commit skips an unchanged level.

Measure finger distance on iOS and Android.
Suppress native WebKit page zoom.
Use nine steps and a minimum font size.
Limit commits to one per frame and enforce the minimum interval.
Schedule the last requested step again if the interval blocks it.
Handle the chip action on pointer down.
Cancel pointer down and touch start on the chip to prevent a mouse event from moving focus.
Do not call `term.focus()` after a step because iOS can open the keyboard.

## Consequences

The first gesture starts at the restored level.
The chip shows that level before the first change.
The final step applies even after rapid input.

Code: `src/web/terminal-main.ts` (`attachZoomControl`, `renderChipLevel`, `baseFontSize`, `currentZoom`, `ZOOM`, `ZOOM_KEY`).
