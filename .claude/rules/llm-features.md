---
paths:
  - "src/server/modules/ask/utils/ask-prompt.ts"
  - "src/server/services/domain/pr-review-findings.ts"
  - "src/server/modules/meetings/utils/meeting-actions.ts"
  - "src/server/modules/meetings/meeting-draft.service.ts"
  - "src/server/modules/meetings/utils/granola-actions.ts"
  - "src/server/modules/playbooks/playbook-generate.service.ts"
  - "src/server/services/orchestration/ticket-generate.ts"
  - "src/server/services/orchestration/group-title-generate.ts"
  - "src/server/services/orchestration/pr-review-session.ts"
  - "src/server/modules/pull-requests/utils/re-review-prompt.ts"
  - "src/server/modules/pull-requests/utils/re-review-verdicts.ts"
---

# LLM feature layer (prompt builders, Claude CLI calls, output parsers)

## What an LLM feature file IS

An LLM feature file builds a prompt, calls the Claude CLI or parses the output of that call.
The prompt builder and the parser are pure functions. Tests run them without a model.
An LLM feature file never trusts the model output.

## Belongs here

- A prompt builder, for example `buildPastePrompt`.
- An output parser and its limits as named constants, for example `parseActionItems` and `MAX_ACTION_ITEMS`.
- An output schema, for example the zod findings schema.
- One function that calls the CLI through `run` from `src/server/shared/exec/exec.ts`.

## Does NOT belong here

- A `node:child_process` import -> `run` in `src/server/shared/exec/exec.ts`.
- The prompt text in the argument list -> the `input` option of `run`, so that the prompt goes on stdin.
- Request parsing or a response status -> the route.
- A board write -> the store, through `boardRepository`.
- Display of the result -> the web module of the feature.

## Conventions

- Send the prompt on stdin. Arguments show in the process list.
- A one-shot call asks for text output, gives an empty tool list, uses a strict MCP config and disables session persistence.
- Give `managedClaudeEnv()` as the `env` of the call.
- Set `timeout`, `maxBuffer`, `signal` and `killEscalationMs` on each call.
- The parser drops a bad section and keeps the others. It fails only when no good section is left.
- Check each field of the output. Accept only an `https` link. Drop text that holds the Dispatch status marker.
- Test the prompt builder and the parser with `node:test`. Stub the CLI with `src/server/test-support/stub-claude.ts`.
- When you change a prompt builder or a parser, update its tests in the same change.

## Exemplars

- `src/server/modules/meetings/utils/meeting-actions.ts`: a pure prompt builder, a parser that drops bad sections, and limits as constants.
- `src/server/modules/meetings/meeting-draft.service.ts`: one tool-less `claude -p` call with the prompt on stdin.

## Legacy modules

`playbook-generate.ts` checks only that the output is not empty. Do not copy that.
Do not restructure an old LLM feature in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
