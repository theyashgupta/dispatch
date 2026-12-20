# Limit file access during playbook generation

Status: accepted

## Context

Draft generation reads file content.
A link can lead outside the source tree.

## Decision

Check each real path against the home directory before reading file metadata.
Use the folder browser case check.
Skip links during directory traversal.
Keep obvious binary files out of the prompt.
Pass source text in the prompt.
Use fixed flags and disable tools.
Run in the private Dispatch directory.
Return a fixed 400 response for an unreadable source.
See docs/adr/card-generation.md.

## Consequences

The child needs no interactive trust approval.
The error does not reveal local paths.

Code: `src/server/modules/playbooks/playbook-generate.service.ts` (`generatePlaybookDraft`, `ingestDir`).
