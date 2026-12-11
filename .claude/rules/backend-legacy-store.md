---
paths:
  - "src/server/store/**"
---

# Legacy store folder (`src/server/store/`)

## What this folder IS

`src/server/store/` is a legacy folder. It holds the board store, its SQLite file layer and the `boardRepository` interface.
`board.store.ts` is the single writer of the board state. Each mutation uses its queue.
The target shape is module `data/` and a small core in `src/server/shared/store/`. `docs/design/backend-module-map.tsv` gives the target of each file.
Do not add a file here. The `PreToolUse` hook and `scripts/server-layout.test.mjs` refuse a new file. The one exception is a `<name>.test.ts` beside a legacy `<name>.ts`.

## Belongs here

- Edits to the files that exist.
- New `boardRepository` methods for a module repository to call.
- Helpers of the store beside it, for example `mapping.ts`.

## Does NOT belong here

- A new store file -> `src/server/modules/<module>/data/`.
- A store call from a route, a controller or a module service -> `data/<module>.repository.ts` of the module.
- A business decision -> a service.
- A second store class or a second writer -> none.

## Conventions

- Run each mutation through the single-writer queue of `board.store.ts`.
- Do not add a second write path to the database or to the in-memory state.
- Run a column check inside the mutator, against the live state (WR-04). Do not read the state, then write it from outside the queue.
- Do not split `board.store.ts` by hand. The store split of `docs/standards/backend-modules.md` defines the two steps.
- Step 1 is active: a module repository calls the store methods. Do not move a method body yet.
- Add a new store method to the `BoardRepository` interface in `store/board-repository.ts`.
- Only `bootstrap/index.ts` calls `setBoardRepository` in source code. Lint enforces this.

## Exemplars

- `src/server/modules/push/data/push.repository.ts`: a module repository over four store methods.
- `src/server/store/board-repository.ts`: the interface that each repository calls.

## Legacy modules

Each file in this folder is legacy. `scripts/server-layout-legacy.txt` lists each path.
Do not restructure the store in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
