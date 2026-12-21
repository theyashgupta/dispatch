# Reject option prefixes in Git references

Status: accepted

## Context

Git treats arguments after the option terminator as paths during a hard reset.
A hard reset refuses paths.
The merge base command does not accept the terminator.

## Decision

Reject a leading dash before either call.
Build pull request references from the digits of a positive safe integer.

## Consequences

A reset throws on invalid input.
A merge base lookup returns null.

Code: `src/server/shared/git/git.ts` (`resetHardTo`, `mergeBase`).
