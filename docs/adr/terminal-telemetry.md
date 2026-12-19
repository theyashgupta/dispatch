# Observe terminal frames after forwarding

Status: accepted

## Context

The backlog sample needs to include the write for the current chunk.
Momentum can produce frames without a full row of movement.

## Decision

Read the opt-in flag once at import.
Attach passive listeners after both pipe calls.
Count payload bytes without reading their content.
Never inject a frame.
Allow for gaps during momentum.
Limit the burst duration, gap count and file size.
Count existing bytes after a restart.

## Consequences

A request cannot activate recording.
A continuous stream cannot keep one record open forever.
A failed write cannot interrupt the terminal.

Code: `src/server/adapters/terminal-telemetry.ts` (`armFlickTelemetry`).
