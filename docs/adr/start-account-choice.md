# Use the server account order in the start dialog

Status: accepted

## Context

The server selects an account when the request omits the account key.
A review has no board default.

## Decision

Keep a limited account in the normal selection order.
Skip accounts that lack a login or folder and accounts that the server does not know.
For a review, keep the stored account even if the server will refuse it.
Show no threshold note because a review does not move to the account with the most room.
Send a base session only for a new session on a card with an active session.
Send only an explicit choice that remains visible and available.
Clear an invalid choice during render and name the account in a note.

## Consequences

A hidden choice cannot pin a session.
The dialog shows the account that the server would select.

Code: `src/web/modules/card-actions/containers/use-start-account.ts` (`useStartAccount`),
`src/web/modules/card-actions/domain/account-choice.ts` (`preselectAccount`, `preselectReviewAccount`, `reviewAccountOptions`, `startAccountChoice`),
`src/web/modules/card-actions/domain/start-request.ts` (`buildStartCardRequest`).
