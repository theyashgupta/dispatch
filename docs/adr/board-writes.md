# Choose when to queue a board write

Status: accepted

## Context

Each board mutation saves all cards and sends a snapshot.

## Decision

Boot settings need no change frame.
Queue changes to registered folders so the start dialog sees them.
Keep the start, sync and cleanup guards in memory because no operation survives a restart.
Set each guard before the first wait.
A poll must keep a card during provisioning to avoid an orphan session.
Separate cards can sync at the same time.
Send runtime connectivity changes immediately without an activity event.
Append orchestration events directly because they touch no card.
Write queued messages directly in synchronous SQLite transactions.
A send must report a storage error before writing to the child.
Finish the current message and claim the next one in one transaction.
Queue chat writes without a board save because the chat list polls separately.
Queue deletion after writes so an earlier write cannot restore the row.
Report failure so the caller keeps the scratch folder.

Check unchanged progress and unknown sessions before entering the queue.
Allow a forced progress write for the read time alone.
Check session ownership again inside the queue so teardown wins over an earlier probe.
Keep stopped session state when a watcher sample arrives late.
Add costs by session ID in the queue because streams lack terminal names and turns can overlap.

## Consequences

An idle poll can avoid a full write without losing a concurrent update.

Code: `src/server/store/board.store.ts` (`setPollInterval`, `setEditors`, `setSyncUnreachable`, `setLoopProgress`, `appendOrchestrationEvent`, `putChat`, `deleteChat`, `setSessionMetersIfSession`, `addSessionCost`, `setSessionStateIfSession`, `setPrsUnknownIfSession`).
