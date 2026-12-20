# Limit removal to the confirmed uninstall scan

Status: accepted

## Context

Confirmation can take time.
A new terminal can start during that interval.
A worktree can contain uncommitted changes.

## Decision

Use one read-only scan for preview, confirmation and execution.
Use `renderPlan` for the preview, the prompt and the final report.
Always give a dry run priority over explicit consent.
Without a terminal, refuse removal unless the caller gave explicit consent.
Ask for confirmation only in an interactive session.
Set the default at each call site to match the prompt.
Use yes for installation and no for removal.
Ctrl-D closes the interface without a line event.
Resolve the prompt with its default on close.
Settle a real answer before calling `rl.close()`.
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
A bare Enter cancels removal.
The close handler cannot replace a real answer with the default.
The caller can report cancellation on end of input.
An uninstall with nothing to remove succeeds.

Code: `src/server/services/orchestration/uninstall.ts` (`scanFootprint`, `renderPlan`, `runUninstall`) and `src/server/bootstrap/cli.ts` (`confirm`, `uninstall`).
