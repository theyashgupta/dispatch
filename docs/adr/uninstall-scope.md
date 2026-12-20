# Limit removal to the confirmed uninstall scan

Status: accepted

## Context

Confirmation can take time.
A new terminal can start during that interval.
A worktree can contain uncommitted changes.

## Decision

Use one read-only scan for preview, confirmation and execution.
Read the worktree registry before removing the database.
List worktrees for manual removal.
Keep settings, board data and live sessions unless the user requests a purge.
Show the ttyd count and scope before confirmation.
The match can include unrelated terminals because ttyd removes the session target from its process line.
Stop only the process IDs from the scan.
Stop ttyd before tmux.
Use exact tmux targets with the `dsp-` prefix because a prefix match can kill a user session.
Unload the macOS service before removing its property list.

Remove only individual files from the scan.
Keep the Dispatch directory and its playbooks.
Remove the vault directory only when empty.
Treat absent files and stopped processes as success.
Report other failures and continue.
Count only successful removals.

## Consequences

A later scan cannot add unseen processes to the confirmed set.
The report can still list worktrees after a purge.
The package remains installed.

Code: `src/server/services/orchestration/uninstall.ts` (`scanFootprint`, `renderPlan`, `runUninstall`).
