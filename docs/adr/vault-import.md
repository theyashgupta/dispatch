# Preserve existing keys during vault import

Status: accepted

## Context

A source key can lack a value line.
Dispatch can already contain a key with the same name.

## Decision

Read the source files without changing them.
Skip existing names.
Use `createKey` for each new name to apply the same checks and file modes.
Keep a missing value unfilled.
Return names only.
Log individual failures on the server and continue.

## Consequences

Dispatch keeps its existing values.
One malformed line cannot stop the whole import.

Code: `src/server/modules/vault/vault.service.ts` (`importFromEnvVault`).
