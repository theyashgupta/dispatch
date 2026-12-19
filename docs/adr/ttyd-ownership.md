# Track ttyd processes by instance and session

Status: accepted

## Context

Two instances can share a home directory.
An adopted process has no child handle.
Old ttyd command lines can exceed the default process scan buffer together.

## Decision

Derive the instance ID from the resolved data directory.
Accept a space or equals sign after the key.
Allow room for old theme data in process scans.
Register a pending start before the first await.
Track both pending and live sessions for cleanup.
Probe adopted processes again and retain their process IDs for termination.

## Consequences

Instances with distinct data directories leave each other’s terminals alone.
Concurrent callers share a start.
A later cleanup can catch a start that finishes after the first scan.

Code: `src/server/adapters/ttyd.ts` (`trackedTtydSessions`).
