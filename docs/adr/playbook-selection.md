# Select playbooks by name

Status: accepted

## Context

The picker needs valid entries, load failures and the last choice in one response.

## Decision

Resolve the selection and kickoff by name.
Reserve the filename stem for file operations.
Return only fixed reasons for invalid files.
Use the filename stem until the parser finds a name.
Keep invalid entries out of the list for session starts.
Check each write on the server because a client can send arbitrary JSON after the access check.
Never use a raw client name as a path.
Keep paths and parser text out of errors.

## Consequences

The picker can show errors and select the default without another request.
The client supplies no path for kickoff.

Code: `src/shared/types.ts` (`Playbook`, `Playbook.slug`, `InvalidPlaybook`, `PlaybookPickerResponse`),
`src/server/modules/playbooks/playbooks.controller.ts` (`playbooksRouter`, `toHttpError`),
`src/server/modules/playbooks/playbooks.service.ts` (`loadPlaybooksForPicker`).
