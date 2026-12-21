# Install Claude hooks at startup

Status: accepted

## Context

The hook contract includes the last assistant message on Stop, timeouts for each entry and tool names and IDs on PreToolUse.
Exit code 2 can block Stop or erase a prompt on UserPromptSubmit.

## Decision

Skip injection below the verified CLI version or if the version check fails.
Use `DISPATCH_HOOKS_DISABLED=1` to simulate this condition.
Seal vault modes before other writes.
Regenerate scripts and settings at each start.
Set executable modes explicitly because the atomic writer applies its mode option only at creation.
Keep session data out of the status script.
Pass it through the tmux environment.
Limit the status request to one second and exit with code zero.

## Consequences

A later write failure cannot skip the seal.
A restart repairs manual edits and updates paths after a move.
Manual sessions without the environment variables skip the status request.
The pane watcher supplies status when hooks are unavailable.

Code: `src/server/modules/vault/hook-setup.service.ts` (`HOOK_SCRIPT`, `installHookArtifacts`, `checkHooksCapability`).
