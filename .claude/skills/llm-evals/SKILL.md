---
name: llm-evals
description: Decides how to change the prompt, the model or the output parser of an LLM feature. Decides how to prove the change with tests and eval cases. Use when a change edits a prompt builder, a model id, a CLI call or an output schema of an LLM feature. Triggers are "change the review prompt", "switch the model", "add a golden case", "the action items are wrong", "the review findings are wrong". Not for the UI of the feature, follow the web rule files.
---

# Change an LLM feature

The rules are in `.claude/rules/llm-features.md`. That file lists the LLM feature files.

## Step 1: find the kind of change

| The change                             | What you do                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| The prompt text                        | Step 2, then Step 4                                                                                                       |
| The output parser or the output schema | Step 3, then Step 4                                                                                                       |
| The model id or the CLI flags          | Step 4 only, with no change to the parser                                                                                 |
| A new LLM feature                      | Copy the shape of `src/server/services/orchestration/meeting-actions.ts` and `meeting-draft.ts`, then do Steps 2, 3 and 4 |

## Step 2: change the prompt builder

1. Keep the builder a pure function. It returns a string.
2. Send the prompt on stdin through the `input` option of `run` in `src/server/adapters/exec.ts`. Do not put the prompt in the argument list.
3. Put user text in the prompt one time only, inside a clear fence.
4. Update the builder test in the same change. The test checks that the user text is present one time and that the format lines are present.

## Step 3: change the parser

1. The parser drops a bad section and keeps the others. It fails only when no good section is left.
2. Keep each limit as a named constant, for example `MAX_ACTION_ITEMS`.
3. Check each field. Accept only an `https` link. Drop text that holds the Dispatch status marker.
4. Add a parser test for each new limit and each new reject path. Use stored raw outputs, not a model call.

## Step 4: prove the change

1. Run the unit tests of the feature. Stub the CLI with `src/server/test-support/stub-claude.ts`.
2. The eval suites go in `evals/` at the repo root. Until a suite exists for the feature, the unit tests are the proof.
3. When a suite exists, run its `prompt` and `replay` layers. They make no model call.
4. Do not run the `model` layer without the word of the user. Each model run costs money on the account.
5. A golden case uses hand-written fictional notes. Do not copy text from a real meeting, a real ticket or a real user.

## Do not

- Do not ask a model to judge the output in a gate. Use exact checks.
- Do not trust the model output. Parse it and check it.
- Do not import `node:child_process` in an LLM feature file.
