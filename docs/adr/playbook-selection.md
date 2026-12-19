# Select playbooks by name

Status: accepted

## Context

The picker needs valid entries, load failures and the last choice in one response.

## Decision

Resolve the selection and kickoff by name.
Reserve the filename stem for file operations.
Return only fixed reasons for invalid files.

## Consequences

The picker can show errors and select the default without another request.
The client supplies no path for kickoff.

Code: `src/shared/types.ts` (`Playbook`, `Playbook.slug`, `InvalidPlaybook`, `PlaybookPickerResponse`).
