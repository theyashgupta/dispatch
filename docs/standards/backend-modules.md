# Backend feature modules

This document is the standard for `src/server/modules/`. The module map of the legacy code and the order of the moves are in `docs/design/backend-module-map.md`.

## Target tree

```
src/server/
  bootstrap/                 composition root: config, app, start of the watchers; routes/index.ts mounts each module router
  shared/                    code that two or more modules use (errors, input parse, exec, tmux, git, paths)
  test-support/              fakes and fixtures, imported only by tests
  modules/
    <module>/
      index.ts               the only public entry of the module
      <module>.routes.ts     Express router: path, zod parse, controller call
      <module>.controller.ts maps the parsed input to a service call and a failure to a typed error
      <module>.service.ts    use cases: decisions and side effects, no HTTP
      <module>.repository.ts the only file of the module that reads or writes the store
      <module>.model.ts      types and pure rules, no IO
      dto/<module>.dto.ts    zod schemas of the request bodies and queries
      utils/<name>.ts        helpers that only this module uses
      <file>.test.ts         the test beside the file that it tests
```

A module can have more than one file of a role when the feature has two parts. Example: `push.service.ts` and `pushover.service.ts`. Each file name ends with its role.

## Rules and their checks

| Rule                                                                                                                 | Check                                               |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| A file in `src/server` is in a module folder with an allowed name, or in `shared/`, `bootstrap/` or `test-support/`. | `scripts/server-layout.test.mjs`, PreToolUse hook   |
| A module imports another module only through its `index.ts`.                                                         | depcruise `module-entry-only`                       |
| Legacy code imports a module only through its `index.ts`.                                                            | depcruise `legacy-through-module-entry`             |
| A route parses the input and calls its controller. It does not import a service, a repository, a model or the store. | depcruise `module-route-calls-controller`           |
| A controller does not import a repository, the store or an adapter.                                                  | depcruise `module-controller-no-repository`         |
| A utils file does not import a route, a controller, a service, a repository or the store.                            | depcruise `module-utils-leaf`                       |
| Only a repository imports the store.                                                                                 | depcruise `module-store-through-repository`         |
| A repository does not import a route, a controller or a service.                                                     | depcruise `module-repository-bottom`                |
| A model imports no Node built-in module, no service and no other module.                                             | depcruise `module-model-pure`, `module-model-no-io` |
| A dto file holds schemas only.                                                                                       | depcruise `module-dto-schema-only`                  |
| A service, repository, model or dto file does not import express or child_process.                                   | oxlint `no-restricted-imports`                      |
| A service does not import a route, a controller or `src/server/routes/`.                                             | depcruise `module-service-no-http`                  |
| No import cycle.                                                                                                     | depcruise `no-circular`                             |

The rules that no check can enforce are in `.claude/rules/backend-modules.md`.

## Reference conventions and the differences

The structure follows the NestJS feature module (one folder for each feature with a controller, a service and DTO classes) and the component structure of Node.js Best Practices (section 1.1, one folder for each business component, and section 1.2, the three tiers entry-points, domain and data-access).

| Item             | NestJS                         | Node Best Practices | Dispatch                                           | Reason                                                                                                            |
| ---------------- | ------------------------------ | ------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Module wiring    | `<name>.module.ts` with DI     | none                | `index.ts` exports, `routes/index.ts` mounts       | Dispatch has no DI container. An ES module export is the public surface.                                          |
| Route table      | decorators on the controller   | entry-points tier   | `<module>.routes.ts`                               | Express has no decorators. The route file is the place for the path and the zod parse.                            |
| Input validation | DTO class and `ValidationPipe` | entry-points tier   | `dto/<module>.dto.ts` with zod                     | The repository uses zod and `parseOrThrow` already.                                                               |
| Tiers            | files in one folder            | three subfolders    | files in one folder, role in the file name         | Most modules have fewer than 20 files. A suffix makes the role visible in a search result and in the import path. |
| Domain           | service and entity             | domain tier         | `service` (side effects) and `model` (pure)        | A pure model file is easy to test and the checks can prove that it is pure.                                       |
| Data access      | TypeORM repository             | data-access tier    | `<module>.repository.ts` over the one SQLite store | The board store is one writer. A repository is a view of that writer for one module.                              |

## The store split

`store/board.store.ts` (5,440 lines) is one class, `BoardStore`. It keeps the board state in memory, writes it through `store/board-db.ts` to SQLite and sends the snapshot to SSE clients. `store/board-repository.ts` is the interface of that class.

The split has two steps.

1. Each module move adds `<module>.repository.ts`. The repository calls the `boardRepository` methods of that module. Example: `modules/push/push.repository.ts` calls `addPushSubscription`, `removePushSubscription`, `listPushSubscriptions` and `setPushoverMissing`. The store file does not change. A test can still install `fakeBoardRepository`.
2. When every module has its repository, the method bodies move from `BoardStore` into the repositories. The store keeps a small core in `shared/store/`: the database handle, the in-memory state, the single write path and the snapshot emitter. Each repository gets the core and owns its tables. The `BoardRepository` interface gets smaller with each module and then goes.

Step 1 changes no behaviour and causes no conflict in the store file. Step 2 starts only after the moves, because each body move changes `board.store.ts`.

## Move method

One pull request moves one module. The pull request has these commits:

1. The pure move. Run `node scripts/move-files.mjs <from> <to> [<from> <to> ...]`. The script runs `git mv` and rewrites each import with the TypeScript language service rename. Delete the moved paths from `scripts/server-layout-legacy.txt`. Fix the paths that `npm run doc-drift` reports. Do not change a test. `git diff -M --stat` must show each file as a rename.
2. The module shape. Split the route into a route and a controller, add the repository and `index.ts`, and point the importers outside the module at `index.ts`. No behaviour change: the moved tests stay the same and pass.
3. The checks. `npm run depcruise` applies the module rules to the new folder at once, because the rules match every path under `src/server/modules/`.

Gates for each move: `npm run check`, `npm run lint:typed`, the visual suite with 0 changed baselines, and a call to each route of the module on an isolated instance started from the packed build.

The example move is `push` (commits on LOCAL-285).
