# Replay transcript changes after a page fetch

Status: accepted

## Context

A page fetch writes the pages it read at the start.
This write can discard changes that the stream merged during the fetch.

## Decision

Read the generation and revision of the newest cached page when the stream opens.
If changes arrive during a successful page fetch, reopen the stream from the restored revision.

Close the stream on a `reset` frame or a change of generation.
Fetch the pages again.
Retry every few seconds if the fetch fails.
Open the stream from the new cursor when the fetch succeeds.
An `end` frame closes the stream for good.

## Consequences

The server replays the changes that the page fetch discarded.

Code: `src/web/queries/transcript-queries.ts` (`connectTranscriptStream`).
