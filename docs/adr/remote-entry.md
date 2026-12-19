# Check access before routing requests

Status: accepted

## Context

WebSocket upgrades bypass Express.
Repeated wrong guesses can lock out a user if the server checks the delay before the code.

## Decision

Use the same loopback or session check for HTTP and upgrades.
Mount verification before the general gate.
Cover the API, sessions and static files.
Check the origin and host before the constant-time comparison.
Compare the code even during a delay.
Apply the delay only to failed attempts.
Reset it on success.
Take the local port from the running server.
Neither settings action accepts arguments from the request.

## Consequences

A valid code always works.
The comparison does not disclose whether a delay applies.

Code: `src/server/routes/remote-auth-gate.ts` (`isRequestAllowed`, `attemptCode`, `verifyHandler`),
`src/server/routes/remote.route.ts` (`remoteRouter`).
