# Map transcript entries to chat events

Status: accepted

## Context

Claude Code writes a stop as a user entry.
A long paste can start with a command.
A subagent repeats the Task prompt.
The free text in a task result can quote tags.

## Decision

Show the stop as a notice.
Keep a paste alone as a message.
Hide unrecognized tag blocks for notices and entries that no person typed.
Use an empty origin for entries that predate origin records.
Read the summary and status before the result.
Read the duration from the usage block after it.
Drop blocks without a summary.
Skip user texts in sidechains.
Hide a withdrawn line and the interrupt marker immediately after it.
Skip warnings for known bookkeeping types.
Return new events and tool events that changed in place.
Save the mapper state before a line.
Include pending compaction summaries in that state.
Let the caller supply `clearedFrom` to keep provider logic outside the domain.

## Consequences

The cache can update each revision.
A second read from the saved state repeats the sequence numbers.
The caller can log new types without adding chat rows.

Code: `src/server/modules/providers/utils/claude-transcript-events.ts` (`userTextBodies`, `createTranscriptMapper`).
