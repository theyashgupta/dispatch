# Keep the terminal page behind the session check

Status: accepted

## Context

The terminal sends a byte stream. Mount its router outside the JSON API and behind the shared access check.
Node handles WebSocket upgrades separately from Express.

## Decision

Use the optional named wildcard `{/*rest}` with Express 5.
A bare wildcard fails at startup.
A required wildcard misses an empty path, with or without a trailing slash.
The application fallback can then send the board page with status 200 inside the terminal frame.

Check the live port before serving the built terminal page or its assets.
Return 404 for an unknown session.
For GET requests, pass a relative path to `sendFile` with the web folder as `root`.
This confines the checks for hidden files and parent paths to the relative path.

Keep forwarding other methods to ttyd without changing the path.
When ttyd 1.7.7 receives a request for its base path without the final slash, it supplies its own redirect.

## Consequences

The terminal page requires a live session even though Dispatch serves the files locally.
The router accepts the initial frame request without an asset name.

Code: `src/server/routes/terminal-proxy.route.ts` (`terminalProxyRouter`).
