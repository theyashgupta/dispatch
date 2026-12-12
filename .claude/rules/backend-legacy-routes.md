---
paths:
  - "src/server/routes/**"
---

# Legacy route folder (`src/server/routes/`)

## What this folder IS

`src/server/routes/` is a legacy folder. It holds the route files and the request schemas of the features that have no module yet.
The target shape is a module: `src/server/modules/<module>/` with a controller and `dto/`. `backend-modules.md` has the module rules.
Do not add a file here. The `PreToolUse` hook and `scripts/server-layout.test.mjs` refuse a new file. The one exception is a `<name>.test.ts` beside a legacy `<name>.ts`.
`docs/design/backend-module-map.tsv` gives the target module and layer of each file.

## Belongs here

- Edits to the route files and the `*-schemas.ts` files that exist.
- The mount line of a module router in `routes/index.ts`.
- `parse-input.ts` with `parseBoardBody` and `canonicalCardParam`, until the boards and cards modules move. The shared HTTP helpers are in `src/server/shared/http/`.

## Does NOT belong here

- A new route file -> `src/server/modules/<module>/<module>.controller.ts`.
- A new request schema file -> `src/server/modules/<module>/dto/<module>.request.dto.ts`.
- A new route for a feature that has a module -> the controller of that module.
- Business logic -> a service.

## Conventions

- An edit to a route handler follows the controller conventions. Read `.claude/rules/backend-controller.md` first.
- Parse each route input with a zod schema. Throw a typed error from `shared/errors/`.
- Do not call `res.status` with a 4xx or 5xx code. Lint enforces this. Two files have an exemption in `scripts/gate-exemptions.mjs`.
- Keep routes free of `exec`, tmux and git calls. Call the board store through `boardRepository`, not `board.store.ts`.
- Await a service only for a named exception in `docs/standards/code-review-rules.md`.
- To move a feature out of this folder, follow the "Move method" of `docs/standards/backend-modules.md`.

## Exemplars

- `src/server/modules/push/push.controller.ts`: the target shape of a route file.
- `src/server/routes/meetings.route.ts` with `meetings-schemas.ts`: a legacy route with a zod parse for each input.

## Legacy modules

Each file in this folder is legacy. `scripts/server-layout-legacy.txt` lists each path.
Do not move or restructure a route file in an unrelated change.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
