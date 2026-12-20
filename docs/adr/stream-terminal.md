# Keep one conversation across chat and terminal views

Status: accepted

## Context

Hooks write the terminal conversation ID to the session.
A fork without turns has no transcript for chat to resume.

## Decision

Resume the same ID.
Stop the stream before launch and again after attachment.
A message during launch can restart the stream.
Kill a partial terminal session if launch fails.
Set a successful session to idle to clear the chat error.

Detach the terminal before the kill.
Return the session to idle.
Apply a queued account after the kill.

## Consequences

Loss detection cannot see a dead pane still on the session.
The terminal state cannot block chat input.
The next message uses the queued account.

Code: `src/server/services/orchestration/stream-terminal.ts` (`continueInTerminal`, `returnToChat`).
