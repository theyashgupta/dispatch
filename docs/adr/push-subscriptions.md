# Evict the least recently subscribed devices

Status: accepted

## Context

An endpoint that keeps failing can occupy a slot indefinitely.

## Decision

Refresh the subscription time when a device subscribes again.
Evict only enough old rows to fit a new endpoint.
Use the single synchronous database handle for eviction and insertion.

## Consequences

No statement can run between those operations.
Subscription operations can run outside the persistence queue because they share no rows with card, metadata or event writes.

Code: `src/server/store/board-db.ts` (`addPushSubscription`, `removePushSubscription`, `listPushSubscriptions`),
`src/server/store/board.store.ts` (`addPushSubscription`, `removePushSubscription`, `listPushSubscriptions`).
