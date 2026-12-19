# End the public tunnel with the server

Status: accepted

## Context

A server restart invalidates the token.
A public URL can still point to the server.

## Decision

Keep the child attached.
Disable automatic binary updates.
Stop the child before rejecting a failed start.
Stop a superseded child even if it returns a URL.
At boot, remove only processes with the tunnel executable and the exact host sentinel.

## Consequences

A failed start cannot leave an untracked public entry point.
Release the stderr buffer when the start completes.
Keep the exit listeners for later failures.
A cold start took about eight seconds, so the timeout allows for network delays.

Code: `src/server/adapters/cloudflared.ts` (`spawnTunnel`).
