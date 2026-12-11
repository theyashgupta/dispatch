---
paths:
  - "src/server/modules/*/data/**"
---

# Data layer (`src/server/modules/<module>/data/`)

## What a data file IS

`data/` holds the only files of a module that read or write the store.
The repository is the view of the board store for one module. The schema is the shape of the stored data.
The store split of `docs/standards/backend-modules.md` defines both files.

## Belongs here

- `<module>.repository.ts`: functions that call the `boardRepository` methods of this module.
- `<module>.schema.ts`: the row types of the stored data of this module.
- `index.ts`: the exports that the services of the module use.

## Does NOT belong here

- A business decision -> a service.
- A zod request schema -> `dto/<module>.request.dto.ts`. A schema file is not a zod schema.
- An import of a controller, a service or `src/server/routes/` -> none. Depcruise `module-data-bottom` enforces this.
- A Node built-in or another module in a schema file -> none. Depcruise `module-schema-no-io` and `module-schema-shape-only` enforce this.
- A column check before a write -> the store mutator. `backend-legacy-store.md` has the WR-04 rule.

## Conventions

- Call the store through `boardRepository` from `store/board-repository.ts`. Do not import `board.store.ts`.
- Do not add a second write path to the database or to the in-memory state. Each write goes through the store writer.
- Step 1 of the store split is active. A repository calls the store methods, and a schema exports the row types of the store.
- Do not move a method body out of `board.store.ts` in a module move. Step 2 starts after all modules move.
- Keep each repository function thin: one store call, the same arguments, the same result.
- Name the files `<module>.repository.ts` and `<module>.schema.ts`. Export them through `data/index.ts`.
- A test that needs board state calls `setBoardRepository(fakeBoardRepository({ ... }))` with only the methods that it uses.

## Exemplars

- `src/server/modules/push/data/push.repository.ts`: four functions, each with one `boardRepository` call.
- `src/server/modules/push/data/push.schema.ts`: one type export from `store/board-db.ts`.

## Legacy modules

The board store is in `src/server/store/`. `backend-legacy-store.md` has its rules.
A legacy service calls `boardRepository` directly. A module service calls `data/`.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
