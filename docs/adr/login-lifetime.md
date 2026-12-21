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

A poll can show this window's login before the start returns 202.
Wait for the start response before the dialog reads the view.
With no local ID, treat a view with an ID as foreign only after all local starts answer.
Reject a different ID when the window has its own ID.
Refresh the view after start or cancellation.
Drop the view when the last dialog stops reading it.
An old result could appear in a new dialog.

## Consequences

Cancellation leaves no child or registry record.
A cancellation during a running login appears in the activity feed.

Code: `src/server/services/orchestration/claude-login.ts` (`finish`, `startLogin`, `cancelLogin`),
`src/web/modules/accounts/domain/login-view.ts` (`isForeignLogin`),
`src/web/modules/accounts/queries/accounts-queries.ts` (`loginStateQueryOptions`, `useLoginStateQuery`, `startLoginMutationOptions`, `cancelLoginMutationOptions`).
