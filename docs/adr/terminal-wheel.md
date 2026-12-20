# Route terminal scroll input by destination

Status: accepted

## Context

An application can enable mouse reports in either buffer.
Xterm ignores `scrollLines` in the alternate buffer.
Without wheel support, xterm can send cursor keys to the prompt.
X10 accepts only button presses.

## Decision

For pixel input in the normal viewport, accumulate distance within the scroll range.
Drain whole rows on animation frames.
Xterm restarts its smooth scroll animation on each event.
Fractional positions can lose distance or overshoot during rapid trackpad input.
Release half the pending rows to balance mouse jumps against trackpad delay.
Leave line input and mouse reports to xterm.

For touch input, check the destination on each move because the buffer can change during a drag.
Send line ticks at the terminal element.
Use the current row height for each tick.
Claude Code scrolls one row per forwarded report.
The five-line tmux copy command does not run on this path.

Capture touches on the document before xterm to prevent duplicate scrolling.
Keep native panning off and use a nonpassive move listener because iOS ignores cancellation on passive listeners.
Allow the initial touch and small movements so a tap can focus the terminal.
Cancel momentum and clear pending movement before any early return at touch start.
Only end gestures that the scroller tracked.
Otherwise a chip tap can start a second momentum loop and lose the first frame handle.
Flush pending movement before release or cancellation to preserve the last part of a drag.
Ignore stale velocity after a pause.

Limit ticks per frame and carry excess distance forward.
Reduce the limit to one when pending reports reach the frame limit.
Clear the count on any output because ttyd can send many frames for one report.
Clear it at gesture start, cancellation and rest.

## Consequences

A slow connection limits repaint traffic.
A lost response cannot throttle the next gesture.

Code: `src/web/terminal-main.ts` (`attachWheelScroll`, `attachKineticScroll`, `scrollMode`, `emitTick`, `outstandingReports`, `KINETIC`, `WHEEL_EASE`).
