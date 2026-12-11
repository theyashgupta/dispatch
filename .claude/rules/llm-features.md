---
paths:
  - "src/server/services/domain/ask-prompt.ts"
  - "src/server/services/domain/pr-review-findings.ts"
  - "src/server/services/orchestration/meeting-actions.ts"
  - "src/server/services/orchestration/meeting-draft.ts"
  - "src/server/services/orchestration/granola-actions.ts"
  - "src/server/services/orchestration/playbook-generate.ts"
  - "src/server/services/orchestration/ticket-generate.ts"
  - "src/server/services/orchestration/group-title-generate.ts"
  - "src/server/services/orchestration/pr-review-session.ts"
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
- One function that calls the CLI through `run` from `src/server/adapters/exec.ts`.

## Does NOT belong here

- A `node:child_process` import -> `run` in `src/server/adapters/exec.ts`.
- The prompt text in the argument list -> the `input` option of `run`, so that the prompt goes on stdin.
- Request parsing or a response status -> the route.
- A board write -> the store, through `boardRepository`.
- Display of the result -> the web module of the feature.

## Conventions

- Send the prompt on stdin. Arguments show in the process list.
- A one-shot call asks for text output, gives an empty tool list, uses a strict MCP config and turns off session persistence.
- Give `managedClaudeEnv()` as the `env` of the call.
- Set `timeout`, `maxBuffer`, `signal` and `killEscalationMs` on each call.
- The parser drops a bad section and keeps the others. It fails only when no good section is left.
- Check each field of the output. Accept only an `https` link. Drop text that holds the Dispatch status marker.
- Test the prompt builder and the parser with `node:test`. Stub the CLI with `src/server/test-support/stub-claude.ts`.
- No eval suite exists yet. Before you change a prompt, a model or a parser, ask the user how to check the output quality.

## Exemplars

- `src/server/services/orchestration/meeting-actions.ts`: a pure prompt builder, a parser that drops bad sections, and limits as constants.
- `src/server/services/orchestration/meeting-draft.ts`: one tool-less `claude -p` call with the prompt on stdin.

## Legacy modules

`playbook-generate.ts` checks only that the output is not empty. Do not copy that.
Do not restructure an old LLM feature in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
