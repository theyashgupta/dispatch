# Reserve the login slot through completion

Status: accepted

## Context

Two requests can start children in one tick.
Cancellation can arrive during setup or after exit.

## Decision

Reserve the slot before the first wait.
Sign out before a repeat login so the CLI cannot reuse a stale token.
Allow ten minutes to change accounts in the browser.
Run exit work once.
Keep the slot until it finishes.
Handle rejections to protect the server process.
Apply pending cancellation inside the login.

## Consequences

Cancellation leaves no child or registry record.
A cancellation during a running login appears in the activity feed.

Code: `src/server/services/orchestration/claude-login.ts` (`finish`, `startLogin`, `cancelLogin`).
