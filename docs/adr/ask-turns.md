# Keep Ask turns in the browser cache

Status: accepted

## Context

The server keeps no conversation.
A long answer can exceed the server limit on every later request.

## Decision

Keep the conversation in the cache until reload.
Send the newest turns and limit each turn to the server maximum.
Remove the unanswered turn before retry.
Reject local turns during a request or after a clear changes the generation.
Abort the request on cancel or clear and discard late replies.

## Consequences

A retry includes the question once.
A local turn cannot separate a question from its answer.

Code: `src/web/modules/ask/domain/ask-conversation.ts` (`askReducer`, `askHistory`),
`src/web/modules/ask/queries/ask-queries.ts` (`askConversationQueryOptions`, `runAskAction`).
