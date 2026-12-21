# Return unstarted cards to the Inbox

Status: accepted

## Context

Cleanup clears the session fields but keeps the branch name.
A user can move a card back to To Do after cleanup.
The Inbox has no control to retry a failed start.

## Decision

Use the same eligibility check in the panel and the move route.
Treat a branch as evidence of a previous session.
Block the move during setup and after a start error.

## Consequences

Cleanup cannot make a previously started card eligible again.
The user can still see a start error and retry the start.

Code: `src/shared/demote-eligibility.ts` (`isDemoteEligible`).
