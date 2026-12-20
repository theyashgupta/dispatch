# Keep terminal history in the web client

Status: accepted

## Context

The alternate screen has no local history.
Claude Code sends synchronized frames when tmux reports support for DECSET 2026.
Each frame causes a full repaint.
A repaint adds no lines to local history.

## Decision

Use the classic renderer.
Disable mouse tracking because tmux forwards the active pane mode even with its mouse option off.
Cancel smcup and rmcup for `tmux-256color`.
Apply the override at boot and after session creation because server options expire with the server.
Keep the status bar off.
Remove the title row when the last teammate pane closes and on reattach.
Claude Code leaves that row in place.
It limits scrolling to part of the screen.
Use explicit `=name:` targets because the hook can run in another session.
Set the history limit before pane creation in the same tmux invocation.
A separate command needs a live server.
A server without sessions can exit.
Match the pane, capture and client limits at 10,000 lines.
Raise the capture limit because Node rejects the whole result above 1 MiB.
Exclude visible rows because tmux redraws them on attach.
Register the history route before the wildcard.
Bound the capture time because the client waits for history before it opens the WebSocket.
Continue to connect if the history request fails or times out.
Append one screen of blank rows to the history before the first tmux redraw.
The redraw starts with `ESC[H ESC[J`.
Xterm clears the viewport in place without adding its rows to history.
The blank rows move the newest history above the viewport before that reset.
Log capture failures because the client ignores them.

## Consequences

The client can scroll and select text locally.
Other clients with the same terminal type can lose screen restoration on exit.
New panes on the shared server use more memory until the server exits.

Code: `src/server/routes/terminal-proxy.route.ts` (`scrollbackHandler`),
`src/server/shared/tmux/tmux.ts` (`ensureNoAltScreenOverride`, `pinPaneBorderOff`, `captureHistory`),
`src/web/terminal-main.ts` (`seedScrollback`, `SEED_FETCH_TIMEOUT_MS`).
