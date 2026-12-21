# Limit terminal reconnections

Status: accepted

## Context

The ttyd process can accept a socket and close it immediately if its tmux target disappears.
In this case the process can stay alive.
An open event alone can reset the retry limit on every attempt.

## Decision

Mount the terminal and fit it before connection so the handshake carries the measured dimensions.
Attach the zoom controls before the socket opens.
Fit at most once per animation frame to avoid resize observer loops and repeated pane repaints when the Android keyboard changes size.
Register the input and resize listeners once.
Let them use the current socket because old listeners retain closed sockets.
Reset the retry count only after the socket stays open for `RECONNECT_STABILITY_MS`.

## Consequences

The client can recover from transient drops.
Immediate disconnects exhaust the retry limit.
The server reports terminal errors when ttyd exits.

Code: `src/web/terminal-main.ts` (`mountTerminal`, `connect`).
