# Retain the group card for restore

Status: accepted

## Context

The group owns the workspace and sessions.
Members appear only inside the group and cannot take individual card actions.

## Decision

Check all members again in the queue before allocation.
A poll can remove a member or another group can claim it.
Create both sides of every link together or refuse the whole group.
Keep member columns at creation.
Copy subsequent group moves in the same mutation with one event for the group.

Keep member IDs in selection order.
Apply column changes to all members.
On unwind, send members to To Do by default or to the Inbox by choice.
Save the whole group card with all sessions marked lost.

## Consequences

Restore can insert the card and use Resume.
Exclude the card, sessions and secrets from the archive summary.

Code: `src/shared/types.ts` (`Card.memberIds`, `Card.groupId`, `UnwindDestination`, `ArchivedGroup`, `ArchivedGroupSummary`),
`src/server/store/board.store.ts` (`mirrorMemberColumn`, `createGroupCard`).
