---
name: llm-evals
description: Decides how to change the prompt, the model or the output parser of an LLM feature. Decides how to prove the change with tests and eval cases. Use when a change edits a prompt builder, a model id, a CLI call or an output schema of an LLM feature. Triggers are "change the review prompt", "switch the model", "add a golden case", "the action items are wrong", "the review findings are wrong". Not for the UI of the feature, follow the web rule files.
---

# Change an LLM feature

The rules are in `.claude/rules/llm-features.md`. That file lists the LLM feature files.

## Step 1: find the kind of change

| The change                             | What you do                                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| The prompt text                        | Step 2, then Step 4                                                                                                               |
| The output parser or the output schema | Step 3, then Step 4                                                                                                               |
| The model id or the CLI flags          | Step 4 only, with no change to the parser                                                                                         |
| A new LLM feature                      | Copy the shape of `src/server/modules/meetings/utils/meeting-actions.ts` and `meeting-draft.service.ts`, then do Steps 2, 3 and 4 |

## Step 2: change the prompt builder

1. Keep the builder a pure function. It returns a string.
2. Send the prompt on stdin through the `input` option of `run` in `src/server/shared/exec/exec.ts`. Do not put the prompt in the argument list.
3. Put user text in the prompt one time only, inside a clear fence.
4. Update the builder test in the same change. The test checks that the user text is present one time and that the format lines are present.

## Step 3: change the parser

1. The parser drops a bad section and keeps the others. It fails only when no good section is left.
2. Keep each limit as a named constant, for example `MAX_ACTION_ITEMS`.
3. Check each field. Accept only an `https` link. Drop text that holds the Dispatch status marker.
4. Add a parser test for each new limit and each new reject path. Use stored raw outputs, not a model call.

## Step 4: prove the change

1. Run the unit tests of the feature. Stub the CLI with `src/server/test-support/stub-claude.ts`.
2. The eval suites are in `evals/` at the repo root. Two suites exist: `meeting-actions` and `re-review`. Select a suite with `--suite <name>`. The default is `meeting-actions`. For a feature with no suite, the unit tests are the proof.
3. `--stub` runs a suite with a fixed stub answer and no model. Use it to test the suite and the checks. A stub scorecard is not a baseline.
4. Do not run a model without the word of the user. Each model run costs money on the account.

### The eval framework

| Part                                | File                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| Runner and CLI                      | `evals/cli.ts` (`npm run evals -- run`, `rescore`, `gate`)                             |
| Worker pool                         | `evals/framework/runner.ts`                                                            |
| Golden set loader                   | `evals/framework/golden-set.ts`                                                        |
| Scorecard                           | `evals/framework/scorecard.ts`                                                         |
| Swap gate                           | `evals/framework/swap-gate.ts`                                                         |
| Suite: exact checks and prompt hash | `evals/meeting-actions/suite.ts`                                                       |
| Golden set                          | `evals/meeting-actions/golden/` (`manifest.json` plus one file for each decision path) |
| Baseline                            | `evals/meeting-actions/baseline.scorecard.json`                                        |
| Suite `re-review`                   | `evals/re-review/suite.ts`, golden set in `evals/re-review/golden/`, no baseline yet   |

### Scoring

1. Exact checks decide pass or fail. `meeting-actions`: `parse`, `count`, `owner`, `dueDate`, `noInvented`. `re-review`: `parse`, `verdict`, `proofInRange`, `noUnknownThread`, `newOnChangedFiles`.
2. A judge result is only a signal in the `signal` field. It never changes pass or fail.

### Golden set

1. Each case has `id`, `path` (the decision path), `source: "hand-written"`, the input and `expected`.
2. A golden case uses hand-written fictional notes. Do not copy text from a real meeting, a real ticket or a real user.
3. When you change a case, increase `version` in `manifest.json` and add a `notes` entry. Then make a new baseline in the same PR, because the swap gate gives INVALID for a different golden version.

### Run and compare

1. A run needs a full model id and a config choice: `CLAUDE_CONFIG_DIR=<dir>`, or `--default-config` for the default account (`npm run evals -- run --default-config --model <claude-model-id>`). The output goes to `evals/.runs/`. Git ignores that folder.
2. `npm run evals -- gate <run.json>` compares the run with the baseline. It fails when an exact check passes on fewer cases. A run on some paths (`--path a,b`) compares only those cases.
3. `npm run evals -- rescore <run.json>` scores the stored outputs again with the current checks. It makes no model call.
4. The swap gate runs on demand only. It is not in `npm run check`, a hook or CI.

## Do not

- Do not ask a model to judge the output in a gate. Use exact checks.
- Do not trust the model output. Parse it and check it.
- Do not import `node:child_process` in an LLM feature file.
