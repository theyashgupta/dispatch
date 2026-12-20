# Restrict access from review sessions

Status: accepted

## Context

The review can plant a link in its config folder.
The tmux server can inherit a token.
Git treats a hidden home config as a fatal read error.

Dispatch runs tmux from a user directory and Git in the worktree.
System services can act for other processes.
A task port can read process memory.

## Decision

Rebuild the config folder before each launch.
A link at the config file or an atomic write path could redirect a write into the home folder.
Keep a real projects folder for transcript access on resume.
Dispatch never writes there.
Allow reads of Claude files that user settings name.
Remove the inherited token.
Reset the Git credential helper and use an empty GitHub CLI config folder.
Skip the global home Git config.
Trust the worktree before launch to avoid a blocking dialog.
Load only user settings and no MCP servers.

Prevent the session from directing an unrestricted process through a path or request.
Hide HOME and shared temporary files.
Restrict writes, Mach services, Apple Events and local sockets.
Quote paths and reject control bytes to prevent extra rules.
Pass the profile inline to avoid an editable file.
Deny Git entries and writable roots last.

## Consequences

The pull request cannot supply hooks or MCP servers through its project settings.

Later SBPL rules take priority.

Code: `src/server/services/domain/review-sandbox.ts` (`sbplString`, `reviewSandboxProfile`, `sandboxArgv`),
`src/server/services/orchestration/pr-review-sandbox.ts` (`prepareReviewConfig`),
`src/server/services/orchestration/pr-review-session.ts` (`reviewLaunch`, `launchReviewClaude`).
