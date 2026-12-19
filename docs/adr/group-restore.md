# Retain the group card for restore

Status: accepted

## Context

The group owns the workspace and sessions.
Members appear only inside the group and cannot take individual card actions.

## Decision

Keep member IDs in selection order.
Apply column changes to all members.
On unwind, send members to To Do by default or to the Inbox by choice.
Save the whole group card with all sessions marked lost.

## Consequences

Restore can insert the card and use Resume.
Exclude the card, sessions and secrets from the archive summary.

Code: `src/shared/types.ts` (`Card.memberIds`, `Card.groupId`, `UnwindDestination`, `ArchivedGroup`, `ArchivedGroupSummary`).
