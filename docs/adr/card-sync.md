# Preserve card state across ticket syncs

Status: accepted

## Context

A retry can follow a successful create with an unreadable reply.
Linear MCP returns the short identifier as `id`.
The poller needs the GraphQL UUID.
Card text can repeat a prompt delimiter.

Older cards can lack a source or Linear metadata.
A missing issue can have work in progress.

## Decision

For MCP sync, check for the API key before launch.
Keep the user MCP configuration and pass the five allowed tool names separately.
An empty tool list or strict MCP configuration would block Linear.
Search for the token before creation.
Omit the ID because the save tool can also update an issue.
Put the token on the last description line.
Mark card fields as data.
Flatten title line breaks to prevent extra prompt lines.
Keep the same character set in `fenceTitle` and the sync prompt.
JavaScript whitespace excludes U+0085.
Accept only an identifier that passes the start check.
Read the UUID with the stored key.
Check the current description for the exact token and verify the creator.
A teammate can use the same token.
Report only GraphQL error codes.

Reconcile all boards of one source inside the queue so a poll cannot undo a move.
Skip collisions across sources on card IDs and terminal names.
Only a complete snapshot can show that a card disappeared.
For cards past To Do, require a missing result from an explicit request by ID.
Request old Done cards last when the limit applies.
Keep absent adopted cards because the board filter can exclude them.
Hold a pushed state until the poll confirms it or the hold expires.
Log a refresh only when the source fields change.

Screen adopted text for markers at the route because the store cannot import services.
Keep the local card ID on adoption.
A poll can create a duplicate before adoption finishes.
Check ownership again in the queue and release the duplicate's token before removal.
Refuse adoption if another local card already adopted the issue.
Keep the duplicate and refuse adoption if it belongs to a group or has passed To Do and Inbox.
Apply the same rule during start and when the duplicate has session data.
Removal could break a group or orphan a session.

Accept the source ID from reconciliation.
Treat an absent source as Linear.
Use the issue ID for updates.
Fill missing links, projects and workflow states on the next poll.
Send the workflow state without redaction.
Remove missing issues in To Do.
Flag cards past To Do and clear the flag on return.
Check and acquire the guard for one card without an intervening wait.
Do not use `await` between the `store.isSyncing` check and `store.beginSync`.
This prevents a second request for the same card from passing the guard.
Let the server own the timeout.
A disconnect after issue creation must not interrupt adoption.
Remove the hook token from the response.

## Consequences

The search alone can take 200 seconds.
Allow 240 seconds for Claude and 15 seconds for the separate lookup.
Escalate a failed termination to release the card guard.
A failed lookup leaves the card without a partial identity.

Keep the Linear priority scale from 1 for urgent to 4 for low.
Zero means no priority.
Use the ISO update time to break ties.
Reset `syncing` on restart so an interrupted sync cannot disable the button.
Keep a service error until retry succeeds.
Never use raw Claude output for this error.

Code: `src/shared/types.ts` (`Card.source`, `Card.issueId`, `Card.syncing`, `Card.syncError`, `SourceIssue`, `ReconcileResult`),
`src/server/store/board.store.ts` (`syncedFieldsChanged`, `trackedIssueIds`, `adoptLinearIdentity`, `applyIssues`),
`src/server/store/mapping.ts` (`heldDisplay`, `isAdopted`),
`src/server/routes/cards.route.ts` (`syncLinearHandler`),
`src/server/services/orchestration/linear-sync.ts` (`buildPrompt`, `parseSyncResult`, `resolveIssueId`, `syncCardToLinear`).
