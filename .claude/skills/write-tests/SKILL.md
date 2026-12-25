---
name: write-tests
description: Decides the kind and the place of a test, a unit test beside the file, a timing test, a visual baseline or an e2e scenario. Use when a change adds or fixes a test, or when a check fails on a test. Triggers are "add a test", "write tests for X", "flaky timing test", "visual baseline changed", "fake the board repository", "add an e2e scenario". Not for an LLM eval case, use the llm-evals skill.
---

# Write a test

The rules are in `docs/standards/frontend-architecture.md` ("Tests") and in `CLAUDE.md` ("Check rule").

## Step 1: find the kind of test

Use the first row that matches the change.

| The test                                                   | Kind         | Place                                                                             |
| ---------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------- |
| Starts a real tmux server, or asserts on real elapsed time | Timing       | Beside the subject, and add the path to `TIMING_FILES` in `scripts/run-tests.mjs` |
| Checks pixels of a screen                                  | Visual       | `tests/visual/` (Playwright)                                                      |
| Drives a full flow across the server, tmux and the CLI     | E2E scenario | `tests/e2e/scenario-<TICKET>-<slug>.e2e.ts`                                       |
| All other tests                                            | Unit         | `<subject>.test.ts` beside the subject                                            |

## Step 2: write the test

### Unit

1. Use `node:test` and `node:assert/strict`. Do not add a test framework.
2. Name the file `<subject>.test.ts`, in the folder of the subject.
3. A web domain file and a `*-queries.ts` file must have a test. The `npm run companion-tests` gate checks this.
4. A new server route, service and domain file must have a test. A new module controller, service and `utils/` file must have a test. The same gate checks the files that the branch adds.
5. A server test that needs board state calls `setBoardRepository(fakeBoardRepository())`. The fake is in `src/server/test-support/fake-board-repository.ts`. Do not call `setBoardRepository` in source code.
6. Stub the Claude CLI with `src/server/test-support/stub-claude.ts`. A test never calls the real CLI.
7. The repo has no `.tsx` test runner. Check a view, a container or a component in a browser.

### Timing

1. Add the path to `TIMING_FILES` in `scripts/run-tests.mjs`. The unit pass then skips the file.
2. Run one timing file with `node scripts/run-tests.mjs timing <file>`.
3. A timing file fails the check only when it fails two times in a row. Do not add a retry in the test.

### Visual

1. The committed baselines are per platform. The Linux baselines come from a CI run. Do not commit a Linux baseline that you rendered on macOS.
2. Fix an unstable screenshot at its cause. Do not make the pixel tolerance larger.
3. Do not run `npm run test:visual:update` to hide a failure. First find the cause of the pixel change.

### E2E scenario

1. Use the name `scenario-<TICKET>-<slug>.e2e.ts`, for example `scenario-LOCAL-163-missing-workspace.e2e.ts`. `scripts/scenario-names.mjs` checks the name.
2. Use the harness in `tests/e2e/harness/`.

## Step 3: run the test

1. Outside a card session, run `npm run check` with `NODE_ENV` unset. It runs the unit pass, then the timing pass as its last step. In a card session, follow `docs/standards/card-checks.md`.
   With `NODE_ENV=production`, the vite dev server breaks React refresh and the visual gallery screens fail (`$RefreshReg$ is not defined`). Outside a card session, run the visual suite and `npm run check` with `env -u NODE_ENV`.
2. Both passes wait for the check slot (`scripts/with-check-slot.mjs`). A wait is normal.
3. To run one test file, use `npm run test:file <file>`. It uses the timing runner, so a failed file runs one more time. With no file it exits 2. It is a short step in the check slot. The short steps are `lint`, `lint:eslint-rest`, `lint:typed`, `lint:fix`, `typecheck` and `test:file`. The long steps are all other gated scripts, for example `check` and `test`. The take order is: a ship check, then a long step that was passed over 3 times, then a short step, then a long step.
4. To add a gated npm script, put `--short` after `with-check-slot.mjs` only for a step of one or two minutes. A script with no flag is long. `scripts/check-slot-holder.test.mjs` lists the short scripts.

## Do not

- Do not skip, comment out or delete a failing test to make a check pass.
- Do not assert on wall-clock time in a unit test.
- Do not put a test in a folder away from its subject.
