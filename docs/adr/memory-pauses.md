# Require more swap use before each pause

Status: accepted

## Context

SIGSTOP releases no memory.
A restart loses the low readings.

## Decision

Require 256 MB more swap after each pause in a run.
End the run below the resume floor.
After restart, resume the oldest automatic pause at or below the ceiling.
Above the ceiling, continue from the highest stored pause reading.

## Consequences

One high reading cannot pause each loop in turn.

Code: `src/server/services/domain/memory-pause.ts` (`decideMemoryPause`, `decideAfterRestart`).
