# Limit Git commands for repository hooks

Status: accepted

## Context

A worktree configuration must not run code in the Dispatch server.

## Decision

Disable Git hooks, external diff commands and text conversion for these calls.

## Consequences

These options do not block clean filter drivers.
Worktree `.gitattributes` files can still affect Git.

Code: `src/server/modules/providers/utils/repo-hooks.ts` (`REPO_HOOK_GIT`).
