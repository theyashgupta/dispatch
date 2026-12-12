---
paths:
  - ".claude/**"
  - "eslint-local/**"
  - "oxlint.config.ts"
  - "eslint.config.ts"
  - ".dependency-cruiser.cjs"
  - "scripts/check-*.mjs"
---

# Agent tooling layer (`.claude/`, lint config, check scripts)

## What agent tooling IS

Agent tooling guides an agent and checks the code. It is the hooks, skills, rule files, lint config, local lint rules and check scripts.
Each check is deterministic and has a fixture.
Agent tooling never holds product logic.

## Belongs here

- Hook scripts in `.claude/hooks/` and their entries in `.claude/settings.json`.
- Skills in `.claude/skills/` and rule files in `.claude/rules/`.
- Lint zones in `oxlint.config.ts` and `eslint.config.ts`, and local rules in `eslint-local/`.
- Import rules in `.dependency-cruiser.cjs`.
- Check scripts `scripts/check-*.mjs` and their tests.

## Does NOT belong here

- A personal setting or an `env` value -> `.claude/settings.local.json`. Git ignores that file.
- Product logic -> `src/`.
- The reasons for a standard -> `docs/standards/`. A rule file points to the standard.
- A second copy of one check -> one script that the hook and `npm run check` both call.
- The agent rules of one layer -> the rule file of that layer.

## Conventions

- Add a fixture to `scripts/check-hooks.mjs` for each new hook decision.
- Add a fixture to `eslint-local/layer-rules.test.ts` for each new lint zone.
- Add a fixture to `eslint-local/layer-rules.test.ts` for each new depcruise rule. The test cruises only the files of `DEPCRUISE_FIXTURES`.
- A hook fails open. Bad input exits 0. A hook makes no network call and no model call.
- A deny reason names the fix and the section of the standard.
- A `Stop` hook exits when the payload says `stop_hook_active`.
- An exemption names a real file and gives a reason.
- A rule file has 30 to 80 lines and the headings of the other rule files. Write it in Simplified Technical English.
- Write one plain glob on each line. `dir/*` also matches each file in a subfolder. To match only direct files, write `dir/*.tsx`.
- The repo hooks do not run in a Dispatch loop session, because the session starts one folder above the repo. CI is the gate there.

## Exemplars

- `scripts/check-hooks.mjs`: one fixture list for the `PreToolUse` decisions, scratch repositories for the `Stop` cases, and one result line for each case.

## Legacy modules

`pretooluse-rules.mjs` holds seven deny rules and the deny-once step in one file. Add a new deny rule to `denyReasons` in that file.
A once-per-session hook writes its marker with `.claude/hooks/session-marker.mjs`.
Do not restructure old tooling in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
