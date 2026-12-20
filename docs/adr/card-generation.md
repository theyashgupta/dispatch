# Share title generation for the same cards

Status: accepted

## Context

React StrictMode can replace a request before the server sees the disconnect.
The request close event also fires after the parser reads the body.

## Decision

Keep independent limits for drafts, group titles and playbooks.
Accept one playbook generation request at a time.
Return 409 for a concurrent request because each request has its own direction and sources.
The editor flag limits only one panel.
Refuse another draft or a different member set with 409.
Join requests with the same sorted member IDs.
Check response close and exclude completed responses.
Cancel title generation when the last caller disconnects.

## Consequences

The replacement can use the first result regardless of event order.
All callers get an editable suggestion from the first snapshot.
The titles can change during generation.

Code: `src/server/routes/cards.route.ts` (`draftInFlight`, `groupTitleRun`),
`src/server/modules/playbooks/playbooks.controller.ts` (`generateInFlight`).
