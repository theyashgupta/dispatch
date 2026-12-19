# Distinguish missing settings from explicit values

Status: accepted

## Context

Older configurations lack settings.
An empty argument string lets the user restore normal Claude permission prompts.

## Decision

Use `DEFAULT_CLAUDE_ARGS` only when arguments are absent.
Pass no extra arguments for an empty string.
Apply the choice at start, resume and restart.
Use the home login for an absent account or `default`.
Use the supplied terminal defaults for missing or invalid settings.
Only `false` disables the update check.

## Consequences

Use `DEFAULT_CLEANUP_DELAY_DAYS` and `DEFAULT_ARCHIVE_RETENTION_DAYS` for missing delays.
Zero requests immediate workspace cleanup but prevents automatic archive deletion.
Load `auto` for an absent status channel.
It prefers hooks and uses the pane for silent sessions.
A channel change requires a restart.
Leave the playbook name absent until a successful kickoff.

Code: `src/shared/types.ts` (`Config`, `Config.claudeArgs`, `StatusChannel`, `DEFAULT_CLAUDE_ARGS`, `DEFAULT_CLEANUP_DELAY_DAYS`, `DEFAULT_ARCHIVE_RETENTION_DAYS`).
