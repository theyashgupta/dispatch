# Leave a deleted chat before removing its cached details

Status: accepted

## Context

The user can change chats during a delete.
Another tab can delete the same chat first.
Claude can write files between visits to the delete dialog.

## Decision

Refuse a second pin until the first finishes because both read the list.
Discard the scratch count when the dialog closes.
Treat a 404 as success.
Check the open chat when the request ends.
Leave the deleted chat before removing its details.
Remove its list row even if navigation fails.

## Consequences

The page does not request the deleted chat during navigation.
A switch to another chat stays in effect.

Code: `src/web/modules/chats/containers/use-chat-actions.ts` (`useChatActions`),
`src/web/modules/chats/queries/chats-api.ts` (`deleteChat`),
`src/web/modules/chats/queries/chats-queries.ts` (`deleteChatMutationOptions`, `chatScratchQueryOptions`).
