# Keep ticket fields inside prompt boundaries

Status: accepted

## Context

A title can add instructions or a status line.
The marker parser reads the kickoff echo.
A model can repeat its output template.

## Decision

Flatten line breaks in titles.
Include carriage return, NEL and both Unicode line separators.
JavaScript whitespace excludes NEL.
Keep the break patterns in kickoff, Linear sync and title generation in agreement.
Break the colon after the status token.
Guard multiline member descriptions separately.
For title generation, mark the ticket list as data.
Use one line per bullet so a field cannot close the fence.
Read the last Phrase heading because the template can precede the answer.
Reject placeholders, headings and status markers.
Limit the first answer line before returning it.

## Consequences

A failed generation preserves the client default.
A successful response with a placeholder would replace it.

Code: `src/server/services/infra/kickoff.ts` (`groupTicketSection`),
`src/server/services/orchestration/group-title-generate.ts` (`flattenField`, `buildPrompt`, `parseGroupTitlePhrase`).
