# Keep setup checks advisory

Status: accepted

## Context

The setup wizard, boot process and doctor share the same checks.

## Decision

Show Node, storage and binary problems without blocking boot.
Offer installation on confirmation only for tmux, ttyd and Git.
Show instructions only for Claude.

## Consequences

Supply hints only for missing binaries.
Return a null command if the binary has no installation action or the system has no package manager.
Use the hint in that case.

Code: `src/shared/types.ts` (`PrerequisiteStatus`, `SetupChecks`).
