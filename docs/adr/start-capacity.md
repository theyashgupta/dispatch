# Reserve a loop slot in the same tick

Status: accepted

## Context

Two starts can see the last free slot.
A timer can run during an asynchronous wait.

## Decision

Serialize cap checks.
One cap lock chain serves the entire process.
If start throughput becomes a concern, use a separate lock for each board.
Keep store writes inside the lock on microtasks.
Prepare a blocked start before checking memory and capacity.
Commit without a wait after the checks.
Exclude Agent done and closed engines from the count.
Stop the sweep on low memory.
Continue after an owner limit because the next owner can differ.
Retry either wait.

For groups, check members, configuration, playbook, workspace, repository presence, base branch and repositories in order.
Check the account and memory before creating the group.
Repeat member checks in the store queue.
Set the start mark synchronously after the cap check.

## Consequences

A timer cannot take the slot between the check and the start.

Code: `src/server/services/orchestration/blocked-start.ts` (`startOne`, `startUnblockedCards`),
`src/server/services/orchestration/boards.ts` (`runningLoops`, `withCapLock`),
`src/server/services/orchestration/group-launch.ts` (`createGroup`, `createAndStartGroup`, `startGroup`).
