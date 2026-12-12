---
paths:
  - "src/server/modules/**"
---

# Backend module (`src/server/modules/<module>/`)

## What a module IS

A module is one folder for one feature that a user sees.
Its `index.ts` is the only public entry of the module.
The standard is `docs/standards/backend-modules.md`. The checks are `npm run depcruise`, `npm run lint` and `scripts/server-layout.test.mjs`.

## Belongs here

- The controller, the services, `data/`, `dto/`, `types/` and `utils/` of one feature.
- One `index.ts` in the module root and one in each folder.
- A test beside each file that it tests.

## Does NOT belong here

- Code that two or more modules use -> `src/server/shared/`.
- Wiring, config load and the start of the watchers -> `src/server/bootstrap/`.
- Fakes and fixtures for tests -> `src/server/test-support/`.
- A route file -> the controller of the module. A module has no route file.
- The rules of one layer -> the layer rule file: `backend-controller.md`, `backend-service.md`, `backend-data.md`, `backend-dto.md`, `backend-types-utils.md`.

## Conventions

- Name a module for the feature that a user sees, for example `boards` or `push`.
- Use the name of the matching `src/web/modules/` folder when one exists.
- Put new code in the module that owns the feature. Put it in `src/server/shared/` only when two or more modules use it.
- Export from the module `index.ts` only what another module or `bootstrap/` uses.
- Export from a folder `index.ts` only what the other files of the module use.
- A file outside a folder imports from the `index.ts` of that folder.
- A file in a folder imports its siblings directly. An import of its own `index.ts` makes a cycle.
- Use `controllers/` or `services/` only when the module has two or more files of that role. Also, the root must be hard to read.
- Create `types/` and `utils/` only for a real file.
- Mount the module router with one line in `src/server/routes/index.ts`.
- To move legacy code into a module, use `node scripts/move-files.mjs <from> <to> ...`.
- Keep a move commit free of other changes. Delete the moved paths from `scripts/server-layout-legacy.txt`.
- One pull request moves one module. The "Move method" section of the standard has the commits and the gates.

## Exemplars

- `src/server/modules/push/index.ts`: exports the router, two services, one util and nothing from `data/` or `dto/`.
- `src/server/modules/push/`: two services in the root, `data/`, `dto/` and `utils/`, each folder with an `index.ts`.

## Legacy modules

`routes/`, `services/`, `adapters/`, `sources/` and `store/` are legacy folders. Each has its own rule file `backend-legacy-*.md`.
Do not add a feature to a legacy folder when a module owns the feature. Add the code to the module.
ESLint `boundaries` gives the element `server-module` to each module folder. Its allow list in `eslint.config.ts` names the legacy folders `services`, `adapters` and `store` for a short time only. Each module move removes the legacy entries that no module file imports after the move.
`chats/chats.controller.ts` can import four `routes/session-*.route.ts` files for a short time only. The sessions move (move 17) removes this exception. `docs/standards/backend-modules.md` names the files.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
