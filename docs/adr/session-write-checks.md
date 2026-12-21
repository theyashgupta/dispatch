# Restrict session writes by function and field

Status: accepted

## Context

Six card fields reflect the active session.
Checking only these fields leaves the session list and its active ID unprotected.
Several cleanup steps write different subsets of the cleanup fields.

## Decision

Check each write against the owner file, the function span and the permitted fields.
Check that each named writer still exists.
Allow migration and session removal to write only the session list and the active ID.
Use a separate list for cleanup writers.

Parse assignments, destructuring targets, increments, decrements and literal sources of `Object.assign`.
Use parser spans because a brace in a string can extend a text match past a function.
Limit exceptions for orchestration context and chat rows to their own files.

## Consequences

The parser cannot identify keys in an opaque source variable.
A check for every such call would report unrelated writes.
The check excludes deletion because `redactCard` deletes fields from a copy.

Code: `scripts/check-invariants.mjs` (`scanSessionFieldAssignments`, `checkSessionProjectionChokepoint`, `checkCleanupMirrorChokepoint`).
