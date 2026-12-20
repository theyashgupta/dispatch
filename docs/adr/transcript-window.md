# Keep a bounded window of transcript events

Status: accepted

## Context

A clear starts another file.
A result can arrive after its call.
A subscriber needs a continuous sequence of events.

## Decision

Read earlier files first with the same mapper for unique IDs and sequence numbers.
Build paths from checked IDs in the same folder.
Never open a path from the file.
Stop at the file limit, a repeated file or the owner boundary.
Read closed files once per generation.
Keep the first read position when thinning the index so all events remain reachable.
Read past a page for late results up to the cached offset.
Stop if the file changes identity.

Follow at most 64 subagent files.
Drop a reader when its call leaves the window.
Read one chunk per load to bound the work before trimming.
Stop after reaching the end if the metadata already showed completion before the read.
Prefix each step ID once because results change the same object.
Ignore results for discarded steps.
Keep the newest top level event and its steps.
Never split a call from its steps when trimming.
Reset clients if a subagent file shrinks or changes identity.
Reset a cursor that missed an evicted event.
Start a new generation to hide a withdrawn line.
Keep the line in the file and model context.

Share one poller per card until the last subscriber leaves.
Keep subscribed caches even above the limit.
After a reset, move the cursor to the current revision so the client can fetch the page again.

## Consequences

Older pages from disk omit subagent steps.
A card without a session or transcript returns no events and a false `found` value.

Code: `src/server/services/orchestration/session-transcript.ts` (`retractTranscriptLine`, `cacheOf`, `clearedChain`, `loadEarlier`, `loadMain`, `loadAgents`, `readAgent`, `addStep`, `addMark`, `trim`, `readOlder`, `frameFor`, `transcriptPage`, `subscribeTranscript`).
