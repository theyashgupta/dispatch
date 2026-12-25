# Use the subscription origin for push links

Status: accepted

## Context

A service worker registration applies to one origin.
Only a client of that origin can act on the link.

## Decision

Use the origin from the subscription row.
Reject a stored host that contains user information or other text outside the host and optional port.
Remove a subscription when its push service returns 404 or 410.
Remove all remote subscriptions when the tunnel turns off or drops and whenever the live token is revoked.
Repeat that cleanup after the store loads at boot and before every token mint.
Use the server-derived origin to preserve loopback subscriptions, including older rows.

## Consequences

A poisoned host cannot cause an open redirect.
A crash can leave persisted rows after the in-memory token is gone.
Startup cleanup removes them before notification delivery starts.
A device using a new tunnel must subscribe again.

Code: `src/server/modules/push/push.service.ts` (`deepLinkUrl`).
