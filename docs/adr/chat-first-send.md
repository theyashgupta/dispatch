# Keep the first message until Claude reports a session

Status: accepted

## Context

A process can exit before it reports a session.
A second click can arrive while the process starts.

## Decision

Wait for an idle stop before sending.
Track the first message and its retry until Claude reports the session.
Exclude sends during launch or while the process runs.
Check folder trust before reading project settings.
Complete admission before creating the record.
Keep the record and text on first send failure.

Cache the first message until the transcript contains a user event.
Attachments can change the text.
Remove the pending row when older pages put the first message out of view.
Forget the message so a lost resume cannot show it again.
Remove the row when the process ends with a notice.
Return an unsent message to the composer.
Do not label it as interrupted.

## Consequences

The person can retry in the same chat.
A second click cannot mark a working chat as failed.

Code: `src/server/modules/chats/chat-stream.service.ts` (`sendChatInput`, `keepFailedFirstSend`),
`src/server/modules/chats/chats.service.ts` (`createChat`),
`src/web/modules/chats/domain/chat-state.ts` (`firstSendPending`, `chatNoticeLabel`),
`src/web/modules/chats/queries/chats-queries.ts` (`createChatMutationOptions`, `useChatFirstSend`).
