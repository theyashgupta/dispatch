# Check access before routing requests

Status: accepted

## Context

WebSocket upgrades bypass Express.
Repeated wrong guesses can lock out a user if the server checks the delay before the code.

## Decision

Check for a local request or a valid session for both HTTP and WebSocket upgrades.
Only the HTTP middleware checks `Sec-Fetch-Site`.
Remote writes and WebSocket upgrades require the exact HTTPS Origin of the live tunnel.
Accept the sentinel or live public host as Host. Ignore forwarded headers.
A remote verification POST also needs Origin. Referer cannot substitute for it.
A QR GET can omit Origin. The code page uses the `origin` referrer policy and successful redirects use `no-referrer`.
Mount verification before the general gate.
Cover the API, sessions and static files.
Check the origin and host before the constant-time comparison.
Compare the code even during a delay.
Apply the delay only to failed attempts.
Reset it on success.
Take the local port from the running server.
Neither settings action accepts arguments from the request.

Select words with crypto.randomInt for unbiased selection.
Use the live passphrase as the HMAC key for a fixed cookie label.
Rotation invalidates old cookies.
Reject all sessions without a live token.
Read the same raw cookie header for HTTP and upgrades.
Treat a decode error as an absent cookie.
Share one delay because the local forwarder presents a loopback peer.
Cap the delay to prevent permanent lockout.
Use four words from the EFF list.
Bound the input length before comparison to limit parsing work.

## Consequences

A valid code always works.
The comparison does not disclose whether a delay applies.

Code: `src/server/routes/remote-auth-gate.ts` (`isRequestAllowed`, `attemptCode`, `verifyHandler`),
`src/server/routes/remote.route.ts` (`remoteRouter`),
`src/server/services/infra/remote-auth.ts` (`mintPassphrase`, `mintToken`, `clearToken`, `signSessionValue`, `parseCookie`, `checkRateLimit`, `recordFailure`).
