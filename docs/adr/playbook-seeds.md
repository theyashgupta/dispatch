# Track built-in playbooks by slug

Status: accepted

## Context

A user can delete a seed.
An update can add a seed to an existing installation.

## Decision

Check both the directory and the JSON array in `.seeded.json`.
Treat a missing or corrupt record as empty.
Record existing slugs without replacing user files.
Save the record atomically with mode 0600.
Replace or remove a retired version only if its hash matches the seed for that slug.
Remove obsolete slugs from the record.

## Consequences

The record preserves deletions across restarts.
A new seed can still arrive.
A lost record can cause another seed pass.

Code: `src/server/modules/playbooks/playbooks.service.ts` (`seedPlaybooks`, `removeRetiredSeed`, `readSeededSlugs`).
