# Separate login data from shared account settings

Status: accepted

## Context

Claude Code uses the configuration path to name the keychain service.
From version 2.1 it adds the first eight hexadecimal digits of the SHA256 path hash for a custom directory.
The home login uses the base name.

## Decision

Keep credentials and login state out of shared links.
Remove old links to blocked entries.
Replace conflicting entries with links to home settings.
Copy the home configuration once without login identity to retain trust and MCP settings.
In tests, map IDs to absolute paths to reuse the original keychain service.
Sign out before removing a managed directory so Claude deletes the keychain item.
Retag sessions before removing the managed default.

## Consequences

Home settings take priority.
Replacement can discard local edits.

Code: `src/server/services/orchestration/claude-account-ops.ts` (`removeAccountAndLogout`),
`src/server/services/orchestration/claude-accounts.ts` (`isBlocklisted`, `externalAccountDirs`, `keychainServiceName`, `planLinks`, `seedClaudeJson`, `removeAccount`).
