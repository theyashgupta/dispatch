# Write the new playbook before deleting the old file

Status: accepted

## Context

A save rebuilds the front matter.
A crash after a rename can leave old content at the new path.

## Decision

Check names without regard to case because APFS can treat both names as equal.
Check each candidate on disk because malformed files still occupy their names.
Allow the current slug on update.
Write the complete new file atomically before removing the old path.
Accept a missing old path on retry or concurrent deletion.

## Consequences

The new path never holds stale content from a rename.

Code: `src/server/modules/playbooks/playbooks.service.ts` (`uniqueSlug`, `updatePlaybook`).
