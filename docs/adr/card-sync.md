# Preserve card state across ticket syncs

Status: accepted

## Context

Older cards can lack a source or Linear metadata.
A missing issue can have work in progress.

## Decision

Accept the source ID from reconciliation.
Treat an absent source as Linear.
Use the issue ID for updates.
Fill missing links, projects and workflow states on the next poll.
Send the workflow state without redaction.
Remove missing issues in To Do.
Flag cards past To Do and clear the flag on return.

## Consequences

Keep the Linear priority scale from 1 for urgent to 4 for low.
Zero means no priority.
Use the ISO update time to break ties.
Reset `syncing` on restart so an interrupted sync cannot disable the button.
Keep a service error until retry succeeds.
Never use raw Claude output for this error.

Code: `src/shared/types.ts` (`Card.source`, `Card.issueId`, `Card.syncing`, `Card.syncError`, `SourceIssue`, `ReconcileResult`).
