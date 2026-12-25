# Dispatch agent router

Dispatch is a local kanban board for Claude Code. Each ticket gets a git worktree and a Claude session in tmux.
The server is `src/server/` (Node, Express, SQLite). The web app is `src/web/` (React, TanStack Router and Query, shadcn). Shared types are in `src/shared/`.
This file names where the rules are. It does not repeat them.

## How the guidance works

1. Rule files in `.claude/rules/` load when you touch a path that matches their `paths` globs.
2. A hook denies the first Write of a new file under a rule file, one time in each session. Read the named rule file, then write again.
3. The gates are the truth. A deny message or a gate message names the fix. Follow it.
4. When no pattern of a rule file fits, STOP. Propose the pattern, agree, then update the rule file in the same PR.

## Rule files

| Path | Rule file |
|---|---|
| `src/web/routes/**` | `web-routes.md` |
| `src/web/modules/*/views/**` | `web-views.md` |
| `src/web/modules/*/containers/**` | `web-containers.md` |
| `src/web/modules/*/components/**`, `src/web/components/**` | `web-components.md` |
| `src/web/modules/*/hooks/**` | `web-hooks.md` |
| `src/web/modules/*/domain/**` | `web-domain.md` |
| `src/web/modules/*/queries/**`, `src/web/queries/**` | `web-queries.md` |
| `src/web/components/ui/**` | `web-ui.md` |
| `src/server/modules/**` | `backend-modules.md` |
| `src/server/shared/**` | `backend-shared.md` |
| Module controller, service, `data/`, `dto/`, `types/` and `utils/` | `backend-controller.md`, `backend-service.md`, `backend-data.md`, `backend-dto.md`, `backend-types-utils.md` |
| `src/server/routes/`, `services/`, `adapters/` and `sources/`, `store/` (legacy) | `backend-legacy-routes.md`, `backend-legacy-services.md`, `backend-legacy-adapters.md`, `backend-legacy-store.md` |
| Prompt builders, CLI calls and output parsers of the LLM features | `llm-features.md` |
| `.claude/**`, lint config, `eslint-local/**`, `scripts/check-*.mjs` | `agent-tooling.md` |

The standards in `docs/standards/` hold the reasons. `docs/standards/code-review-rules.md` holds the named exceptions.

## Skills

Before you do one of these tasks, invoke the skill.

| Task | Skill |
|---|---|
| A new page or a new feature area of the web app | `scaffold-module` |
| A new backend API area, or a move of legacy code into a module | `scaffold-backend-module` |
| A shadcn primitive that `components/ui` does not have | `add-shadcn-component` |
| A new or fixed test, a timing test, a visual baseline, an e2e scenario | `write-tests` |
| A new or changed lint rule, depcruise rule, check script, hook deny or exemption | `lint-gates` |
| A change to a prompt, a model id, a CLI call or an output parser of an LLM feature | `llm-evals` |
| The release notes of a shipped milestone | `release-notes` |

## Gates

| Gate | Command | Runs in |
|---|---|---|
| Format | `npm run format:check` | Stop hook, `npm run check`, CI |
| Lint (oxlint and ESLint) | `npm run lint` | Stop hook, `npm run check`, CI |
| Typed lint | `npm run lint:typed` | Stop hook, CI |
| Types | `npm run typecheck` | Stop hook, `npm run check`, CI |
| Import rules | `npm run depcruise` | Stop hook, `npm run check`, CI |
| Web layout | `npm run web-layout` | Stop hook, `npm run check`, CI |
| Companion tests | `npm run companion-tests` | Stop hook, `npm run check`, CI |
| Exemption hygiene | `npm run check-exemptions` | Stop hook, `npm run check`, CI |
| Server layout | `scripts/server-layout.test.mjs` | `npm run check`, CI |
| Hook decisions | `npm run check-hooks` | `npm run check`, CI |
| Dead code, invariants, doc drift, token gates, tmux socket | `npm run check` | `npm run check`, CI |

Oxlint checks zones, comment form and 11 React rules. ESLint checks boundaries, naming, JSDoc shape and five React rules (`purity`, `globals`, `immutability`, `config` and `gating`).

The exemptions of the script gates and the oxlint gates are in `scripts/gate-exemptions.mjs`. Each entry has a reason.
The `PreToolUse` hook also denies some edits before they happen. `scripts/check-hooks.mjs` has a fixture for each deny.

## Check rule

1. In a card session, run `npm run check:light` and each changed test file one time. CI of the pull request runs the heavy checks. See `docs/standards/card-checks.md`.
   The check slot refuses `typecheck`, `lint:typed`, `check` and `test` in a card session. In a ship session or on a release card, set `DISPATCH_CHECK_CLASS=ship` for the check command. Use `DISPATCH_ALLOW_HEAVY_CHECKS=1` only in the ship session or for work outside a card.
2. Outside a card session, run `env -u NODE_ENV npm run check`. It waits for the check slot of `scripts/with-check-slot.mjs`. A wait is normal.
3. The slot has two classes. Short: `lint`, `lint:eslint-rest`, `lint:typed`, `lint:fix`, `typecheck` and `test:file` (one test file). Long: all other gated scripts, for example `check` and `test`. The take order is: a ship check, then a long step that was passed over 3 times, then a short step, then a long step. A step never interrupts the step that runs.
4. Run one heavy command at a time. The `write-tests` skill has the details of the unit and timing passes.

## Repo-wide rules

1. Put a `node:test` file beside each file that it tests.
2. Write no new comment unless it is a tool pragma, a one-line pointer to `docs/adr/`, or a JSDoc on a function, method, hook, schema or validator that gives a reason that the code cannot show. Use one summary line and `@remarks` with 3 sentences at most. `npm run comment-ratchet` fails when the density (comment lines for each 100 code lines) is higher than the density in `scripts/comment-baseline.json`. A new reason does not need a deleted reason, but it must not raise the density. The skill `delete-comment` and `docs/standards/comments.md` have the classes and the rules.
3. Do not write planning words, phase names or ticket plans in `src/`. `npm run doc-drift` checks this.
4. Write rule files, skills, hook messages and error messages in Simplified Technical English.
5. A test never calls the real Claude CLI. Use the stubs in `src/server/test-support/`.

## Hooks in a Dispatch loop

A Dispatch loop session starts one folder above the repo. There the repo hooks do not run, and the rule files load only after the first touch in the repo. CI is the gate for a loop session. LOCAL-287 fixes this.
