---
name: lint-gates
description: Decides if a convention gets an oxlint rule, a layout entry, a depcruise rule, a check script or an exemption, and adds the fixture. Use when a change adds or edits an oxlint or ESLint rule, a depcruise rule, a check script, a hook deny or an exemption. Triggers are "make this a lint rule", "add a gate", "exempt this file", "enforce this convention", "why does lint fail on this file". Not for a lint error in product code, do what the message of the error tells you.
---

# Add or change a gate

The rules are in `.claude/rules/agent-tooling.md`.

## Step 1: find the kind of gate

Use the first row that matches the convention.

| The convention                                                  | Gate             | Place                                                                          |
| --------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------ |
| A file must be in a set of folders, or must have a name pattern | Layout script    | `scripts/web-layout.mjs` for `src/web/`                                        |
| A file must have a companion file, for example a test           | Companion script | `scripts/companion-tests.mjs`                                                  |
| A folder must not import a different folder                     | Import rule      | ESLint `boundaries` in `eslint.config.ts`, or `.dependency-cruiser.cjs`        |
| A file must not hold a syntax shape, a call or a class name     | Syntax rule      | A zone in `oxlint.config.ts` with `syntax/restricted-syntax` or a sibling rule |
| A file must not use a global                                    | Globals rule     | `eslint/no-restricted-globals` in a zone of `oxlint.config.ts`                 |
| A raw design value (colour, size, motion)                       | Token gate       | `scripts/check-token-gates.mjs`                                                |
| The convention needs types or a count of readers                | No gate          | Write it in the rule file of the layer                                         |

Prefer oxlint to ESLint. Use ESLint only for `boundaries`, `check-file`, `jsdoc` and five `react-hooks` rules (`purity`, `globals`, `immutability`, `config` and `gating`). Oxlint runs `local/comments-jsdoc-only` and the other 11 React rules.

## Step 2: write the gate

### oxlint zone

1. An override replaces the options of a rule. It does not merge them. Spread `globalSyntax` and the zone syntax into each new override of `syntax/restricted-syntax`.
2. When the file set is different from all zones, use a sibling rule name in `eslint-local/restricted-syntax.js`. Do not change the options of a zone that exists.
3. The message names the fix and the section of the standard.
4. Add a red fixture and a green fixture to `eslint-local/layer-rules.test.ts`. Add the rule id to `BAN_RULES` if it is new.

### Script gate

1. Put the decision in a pure exported function. Only `main` reads git or the disk.
2. Add `scripts/<name>.test.mjs` with a red case, a green case and an exemption case.
3. Add the script to `check:unlocked` in `package.json`, before `test:timing`.
4. A script that a hook also calls fails open on bad input.

## Step 3: add an exemption

1. Add the file to the list of the gate in `scripts/gate-exemptions.mjs`, with a reason. Do not use an inline disable comment.
2. The reason tells why the file is not fixed now.
3. `npm run check-exemptions` fails when an entry names a file that does not exist or has no reason. It also fails on a blanket disable or an inline disable of a `syntax/`, `local/` or `boundaries/` rule, `exhaustive-deps` or `rules-of-hooks`.
4. A layout or companion exemption that matches no failure fails the gate. When you fix the file, remove its entry.

## Step 4: prove the gate

1. Write a throwaway file that breaks the rule.
2. Run the gate command. It must fail and name the file.
3. Remove the throwaway file with one plain `rm` on its literal path.
4. Run the gate again. It must pass.
