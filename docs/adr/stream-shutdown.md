# Drain child pipes during stream shutdown

Status: accepted

## Context

A child can still need the last answers on stdin.
An unread pipe can stall the child.

## Decision

End stdin before the delay for SIGTERM.
Drain stderr and keep only a redacted 2 KB tail because it can contain paths.
Ignore stdin errors after child exit.

## Consequences

The child can read the last answers.
A broken pipe cannot stop the server.

Code: `src/server/modules/providers/utils/claude-stream.ts` (`spawnClaudeStream`).
