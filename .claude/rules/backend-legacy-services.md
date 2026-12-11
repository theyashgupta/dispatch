---
paths:
  - "src/server/services/**"
---

# Legacy service folder (`src/server/services/`)

## What this folder IS

`src/server/services/` is a legacy folder with three tiers: `orchestration/`, `domain/` and `infra/`.
The target shape is a module. `docs/design/backend-module-map.tsv` gives the target module and layer of each file.
Do not add a file here. The `PreToolUse` hook and `scripts/server-layout.test.mjs` refuse a new file. The one exception is a `<name>.test.ts` beside a legacy `<name>.ts`.

## Belongs here

- Edits to the files that exist.
- `orchestration/`: flows that compose adapters and store writes. The target layer is a module service.
- `domain/`: pure rules and builders. The target layer is module `utils/`, or a service for a decision.
- `infra/`: config, paths, preflight, vault and other file-backed plumbing. The map gives the module of each file.

## Does NOT belong here

- A new service file -> `src/server/modules/<module>/<name>.service.ts`.
- A new pure rule -> `src/server/modules/<module>/utils/<name>.ts`.
- Code that two or more modules use -> `src/server/shared/`.
- A new feature in a file here when a module owns the feature -> the module.

## Conventions

- An edit to an orchestration flow follows the service conventions. Read `.claude/rules/backend-service.md` first.
- An edit to a domain file follows the utils conventions. Read `.claude/rules/backend-types-utils.md` first.
- Keep `domain/` pure. It imports `src/shared/` only. It runs no subprocess and reads no store.
- Keep each orchestration step idempotent. Do not add a second write path to the board state.
- Read and write the board store through `boardRepository`. A test replaces it with `fakeBoardRepository`.
- Run a subprocess in `infra/` only through `shared/exec/exec.ts`.
- To move a feature out of this folder, follow the "Move method" of `docs/standards/backend-modules.md`.

## Exemplars

- `src/server/modules/push/push.service.ts`: the target shape of an orchestration flow.
- `src/server/modules/push/utils/pushover.ts`: the target shape of a domain rule.

## Legacy modules

Each file in this folder is legacy. `scripts/server-layout-legacy.txt` lists each path.
`services/domain/claude-args.ts` and `services/domain/workspace-paths.ts` have no test beside them. Do not copy them.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
