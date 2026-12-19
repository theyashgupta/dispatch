# Forward terminal traffic to the live session

Status: accepted

## Context

A card can have multiple sessions.
A restart can change a port.
Node can close a request stream before the response arrives.
A body on a persistent connection can stall the next request to ttyd 1.7.7.

## Decision

Decode the session ID the same way for HTTP and WebSocket requests.
Accept the same trailing separator.
Match the ID exactly against live sessions, including inactive sessions.
For reviews, use the tmux name and the port that Dispatch tracks.
Resolve each request again.
Reject unknown targets.
Never insert the ID into a command, path or regular expression.
Keep the ttyd base path.
Use a fresh socket for each HTTP request.
Pipe a body only when the request declares a length or transfer encoding.
Check response completion on response close.
For upgrades, write the raw headers and buffered bytes in order before piping.
Stop the handshake timer on the first upstream byte.
Abort the upstream connection on client disconnect.

## Consequences

The first WebSocket frame stays intact.
An idle terminal can stay connected.
A completed GET request stream cannot cancel a pending response.

Code: `src/server/adapters/terminal-proxy.ts` (`resolveLiveTtydPort`, `httpForward`, `upgradeForward`, `terminalProxyUpgrade`).
