# Verify the tools of the isolated connector call

Status: accepted

## Context

A server can report a connection before the tool list arrives.
A fast start can race the connector fetch.

## Decision

Wait for the connector list before the first turn.
Match only the server name before the first separator in the list.
Exclude user settings and default tools.
Use `dontAsk` with the connector allowlist.
Check the server and its tools in the init event.
Never use model text as proof.

## Consequences

Return `connector-unavailable` if the list includes the connector but the call does not load it.

Code: `src/server/modules/meetings/connector-call.service.ts` (`connectorLoaded`, `connectorCallArgs`),
`src/server/modules/meetings/connector-list.service.ts` (`parseLine`),
`src/server/modules/meetings/granola-round.service.ts` (`checkGranolaConnection`).
