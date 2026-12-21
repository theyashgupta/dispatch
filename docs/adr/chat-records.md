# Use the chat record in memory during deletion

Status: accepted

## Context

The stream port reads synchronously and writes whole rows without a wait.
A late write can restore a row.

## Decision

Apply edits in memory before writing the row.
Mark the ID before stopping the process.
Hide the chat from sends and launches.
Keep port changes in memory during deletion.
If the process survives or the row delete fails, clear the mark and write the record.
Report the failure.

## Consequences

A retry keeps the changes.
A successful delete leaves no record for a late write.

Code: `src/server/modules/chats/chat-stream.service.ts` (`chatRecord`, `removeChat`, `changeChat`, `writeChat`).
