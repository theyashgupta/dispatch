# Count the managed default once

Status: accepted

## Context

A session on the former default can still use the same Claude identity.
The terminal identity owns the connectors.

## Decision

Move the pointer with the registry change in one serialized operation.
Use the default position on adoption.
Exclude the home entry from chain order and name checks after adoption.
Resolve old default sessions to the managed account.
Use the managed login for headless calls.
Fall back to home if its directory is missing.

## Consequences

Readers see the managed ID with its pointer.
The same login cannot create a name conflict with itself.

Code: `src/server/services/orchestration/claude-accounts.ts` (`readChainOrder`, `registryEmailNames`, `displayNamesOf`, `adoptManagedDefault`, `managedClaudeEnv`, `canonicalAccountId`).
