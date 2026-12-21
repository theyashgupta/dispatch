# Use the subscription origin for push links

Status: accepted

## Context

A service worker registration applies to one origin.
Only a client of that origin can act on the link.

## Decision

Use the origin from the subscription row.
Reject a stored host that contains user information or other text outside the host and optional port.
Prune subscriptions only on status 404 or 410.

## Consequences

A poisoned host cannot cause an open redirect.
After a tunnel hostname change, an old subscription can still receive a push with a link to a dead host.

Code: `src/server/modules/push/push.service.ts` (`deepLinkUrl`).
