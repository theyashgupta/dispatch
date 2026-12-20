# Apply chat account changes between turns

Status: accepted

## Context

A send can reach a child during an account change.
A queued choice can outlive the process.

## Decision

Check for work and start the stop without a wait between them.
Fail if the old child survives.
Write the pick in memory before the first wait.
Apply a queued pick before launch after a restart.
A direct header switch includes pinned chats.
Drop a stale target first.
Chats without a pick use the active account at launch.
Refuse an unusable pick.
Record the launch account for transcript lookup.
Use the account default for a model that the account does not offer.
Show a composer note.

## Consequences

The shared projects folder lets another account resume the conversation.
A pick of the current account still pins it and cancels a queued pick.

Code: `src/server/modules/chats/chat-stream.service.ts` (`moveNow`, `applyChatAccountChoice`, `chatLaunch`, `writePick`, `moveChatAccount`).
