# Serialize vault writes and preserve sealed files

Status: accepted

## Context

One process writes the vault.
Concurrent mutations can lose an acknowledged write or mix snapshots.
Empty metadata can hide values that the runner still exports.

## Decision

Read metadata from disk for each call.
Treat only a missing file as empty.
Reject malformed metadata.
Serialize mutations with a promise chain.
Complete the reads before the write.
Write values before metadata and write the schema last.
Set directory mode 0700 and file mode 0600 on each write.
The creation options alone do not repair loose modes.

## Consequences

A failed read stops the mutation.
Corrupt metadata produces a server error.
A crash can leave the schema behind the values.

Code: `src/server/modules/vault/vault.service.ts` (`readMetadata`, `serialized`, `writeStore`).
