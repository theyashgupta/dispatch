# Keep worktree ownership with the session start

Status: accepted

## Context

One card can have several sessions.
The identifier check rejects a second numeric suffix.
A restart can find an existing worktree.

## Decision

Check the bare ticket identifier again after route validation.
Use the identifier for the first session name.
Append the ordinal for later sessions.
Use the same name for tmux, the branch and the workspace directory.
Take the parent branch from the reservation once.
Use the local reference because Dispatch does not push it.
Check for a registered worktree before a fetch.
Serialize Git calls per repository because concurrent branch creation can lock `.git/config`.
Record each creation as it occurs.
Undo only those creations in reverse order.
Ignore errors during undo.

## Consequences

A parent branch change cannot alter the start reference.
A restart can reuse a worktree offline.
Rollback preserves existing branches.

Code: `src/server/services/orchestration/steps.ts` (`prepareWorkspace.run`, `createRepoWorktree`, `withRepoLock`, `createWorktrees.undo`).
