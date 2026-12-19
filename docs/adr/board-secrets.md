# Separate stored credentials from client state

Status: accepted

## Context

Live sessions continue across server restarts.
The server needs the hook token to authenticate their requests after a restart.

## Decision

Rebuild the token registry from stored tokens.
Keep `~/.dispatch` at mode 700.
Remove tokens from the card and all sessions before REST reads or SSE delivery.
Clear the registration with the session fields.
Keep the tunnel passphrase in memory only.
Send it on the live tunnel frame.
Never save it to disk.

## Consequences

Keep secrets out of the append-only activity log and terminal and start diagnostics.
Use `spawn` for a ttyd start failure or readiness timeout.
Use `died` for an exit during tracking.
Send editor availability flags without executable paths.
Exclude the Linear key from poll data.
Report transport failure separately from stale data.
The client checks whether the data age exceeds twice the poll interval.

Code: `src/shared/types.ts` (`BoardSnapshot`, `Card.hookToken`, `Session.hookToken`, `ActivityEvent`, `TerminalError.stderr`, `StartError.stderr`, `TunnelState`).
