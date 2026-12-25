# Checks of a card session

This is the one copy of the rule. Put this file word for word into each subagent brief.

## Run on the Mac

1. Run each changed test file one time: `npm run test:file -- <file>`. Do not run a timing or browser test.
2. Before `READY_FOR_PR`, run `npm run check:light`.
3. `check:light` runs `format:check`, `lint`, the two layout checks, `invariants` and `depcruise`.
4. Do not add an exemption or a line on a legacy list.

## Only CI runs

The check slot refuses `typecheck`, `lint:typed`, `check` and `test` in a card session. GitHub CI runs them.
In a ship session or on a release card, set `DISPATCH_CHECK_CLASS=ship` for the check command.
Use `DISPATCH_ALLOW_HEAVY_CHECKS=1` only in the ship session or for work outside a card.

Do not run these on the Mac: `typecheck`, `lint:typed`, `deadcode`, `comment-ratchet`, `check`,
`check:static`, `check:changed`, repeated test runs, timing tests and browser tests.
CI cannot find type errors before you push. Read your new code for type errors and typed lint errors.

## Test safety

1. A test must not start real tmux. A test must not start the real Claude CLI or the real Codex CLI. With `DISPATCH_CARD_ID` set, the test runner guards these commands and permits `tmux -V`.
2. A test must not reach a real process kill.
3. In `src/server/services/orchestration/`, do not run `stream-session.test.ts` or `stream-session-owner.test.ts`.
4. If a test file that you must run starts tmux or a child process, stop. Print `Question for the delegate`.

## Rules that a new test file can break

1. A server module imports a different module only through its `index.ts` (`module-entry-only`). This applies to tests also.
2. A test must not assign session fields on a card (`NEW-21`). Examples: `tmuxSession`, `workspacePath`, `sessions`, `activeSessionId`.
3. Put a server test beside its file, in a place that `scripts/server-layout.mjs` permits.
4. Put a web test beside its file, in a place that `scripts/web-layout.mjs` permits.
5. A web `containers` folder holds only `use-*` hook files, their tests and `*Container.tsx` files.
6. A test must not wait on the wall clock. Use mock timers.

## Known limits

1. `docs/known-limits.md` holds each known limit of the product, one on each line.
2. If your change makes a new limit, add its line with `next` as the release.
3. If your change corrects a limit, remove its line. Search the file for the area and the UI text that you changed.
4. Put these edits in the same pull request as the change.

## Report a papercut

A papercut is a small failure of the pipeline. Do not correct it in the current task.

1. Write one line for each: `PAPERCUT: <what went wrong> | <cost> | <mechanism>`.
2. Put the lines above the `DISPATCH_STATUS` line.
3. A subagent ends its report with these lines. The card copies them into its own report.
