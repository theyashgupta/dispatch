# Read partial loop records independently

Status: accepted

## Context

A new PRD can lack state and attempt files.
The plugin can remove the engine file before a close.

## Decision

Parse files separately and limit warnings.
Let the caller decide which missing files need warnings.
Match ledger columns by name because layouts vary.
Read each unit up to the next level two or three heading.
Use the first retry budget in each phase.
Cache the last roadmap parse because one read parses it twice.
Keep a pass with an invalid time.
Use a null time for that pass.
Restore the engine state after file removal.
Include the slug in the open engine body to identify the loop folder.
Identify a single PRD by its PRD field or an empty roadmap path.
A PRD outside the root lacks the PRD field.
A ticket can have a roadmap.
Reject a completion file on a known slug or session mismatch.

## Consequences

A bad file cannot block the other reads.
For a single PRD without phase headings, the engine close establishes completion.

Code: `src/server/services/domain/loop-progress.ts` (`parseRoadmap`, `parseProgressFile`, `parsePhases`, `parseStateLines`, `closedEngineText`, `openEngineText`, `parseText`, `buildLoopProgress`, `buildPrdProgress`),
`src/server/services/domain/prd-progress.ts` (`isPrdModel`, `doneMatchesLoop`).
