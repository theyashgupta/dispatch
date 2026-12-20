# Restrict access from review sessions

Status: accepted

## Context

Dispatch runs tmux from a user directory and Git in the worktree.
System services can act for other processes.
A task port can read process memory.

## Decision

Prevent the session from directing an unrestricted process through a path or request.
Hide HOME and shared temporary files.
Restrict writes, Mach services, Apple Events and local sockets.
Quote paths and reject control bytes to prevent extra rules.
Pass the profile inline to avoid an editable file.
Deny Git entries and writable roots last.

## Consequences

Later SBPL rules take priority.

Code: `src/server/services/domain/review-sandbox.ts` (`sbplString`, `reviewSandboxProfile`, `sandboxArgv`).
