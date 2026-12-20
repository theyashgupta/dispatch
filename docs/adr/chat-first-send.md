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

## Consequences

The person can retry in the same chat.
A second click cannot mark a working chat as failed.

Code: `src/server/modules/chats/chat-stream.service.ts` (`sendChatInput`, `keepFailedFirstSend`),
`src/server/modules/chats/chats.service.ts` (`createChat`).
