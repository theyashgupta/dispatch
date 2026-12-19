# Backend feature modules

This document is the standard for `src/server/modules/`. The module map of the legacy code and the order of the moves are in `docs/design/backend-module-map.md`.

## Target tree

```
src/server/
  bootstrap/                      composition root: config, app, start of the watchers; routes/index.ts mounts each module router
  shared/                         code that two or more modules use (errors, input parse, exec, tmux, git, paths)
  test-support/                   fakes and fixtures, imported only by tests
  modules/
    <module>/
      index.ts                    the only public entry of the module
      <module>.controller.ts      the Express router of the module: path, zod parse with a request dto, service call
      <module>.service.ts         use cases: decisions and side effects, no HTTP
      controllers/                optional, when the module has two or more controllers
        index.ts
        <name>.controller.ts
      services/                   optional, when the module has two or more services
        index.ts
        <name>.service.ts
      data/
        index.ts
        <module>.repository.ts    the only file of the module that reads or writes the store
        <module>.schema.ts        the shape of the stored data
      dto/
        index.ts
        <module>.request.dto.ts   zod schemas of the request bodies, params and queries
        <module>.response.dto.ts  the shape of the responses
      types/
        index.ts
        <name>.ts                 TypeScript types that the files of the module share
      utils/
        index.ts
        <name>.ts                 helpers that only this module uses
      <file>.test.ts              the test beside the file that it tests
```

1. The module has no route file. The controller file defines the routes and exports the router. A controller parses the input with a request dto, calls a service and maps a failure to a typed error. It has no business logic.
2. A module can have more than one controller or service. Keep them in the module root, or put them in `controllers/` or `services/` when there are two or more. Each name ends with its role. Example: `push.service.ts` and `pushover.service.ts` stay in the root of `push`.
3. `schema` is the shape of the stored data. It is not a zod request schema. A zod request schema is in a request dto.
4. Each folder of a module has an `index.ts`. A file outside a folder imports from the `index.ts` of that folder. A file in a folder imports its siblings directly, not through its own `index.ts`, because that makes a cycle.
5. Create `types/`, `utils/`, `controllers/` or `services/` only when the module has a file for it.
6. A pure rule goes to `utils/` when it is a helper, or stays in a service when it is a decision. Example: the Pushover rules of `push` (`missingPushover`, `pushoverStartLine`) are in `utils/pushover.ts`. They have their own pure test, and a move into the service would make that test load the vault and the store.

## Rules and their checks

| Rule                                                                                                                                                                                                                                                        | Check                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A file in `src/server` is in a module folder with an allowed name, or in `shared/`, `bootstrap/` or `test-support/`.                                                                                                                                        | `scripts/server-layout.test.mjs`, PreToolUse hook, ESLint `check-file`       |
| A module imports another module only through its `index.ts`.                                                                                                                                                                                                | depcruise `module-entry-only`                                                |
| Legacy code imports a module only through its `index.ts`.                                                                                                                                                                                                   | depcruise `legacy-through-module-entry`                                      |
| A file in `src/web/`, `src/shared/` or `src/server/routes/` does not import `src/server/modules/providers/`. The rule does not match provider file names yet: ticket LOCAL-359 holds the 10 route imports of `claude-*` services and adds the name pattern. | depcruise `providers-not-from-web-or-routes`                                 |
| A file outside a module folder imports that folder only through its `index.ts`.                                                                                                                                                                             | depcruise `module-folder-through-index`, `module-other-folder-through-index` |
| A controller does not import `data/`, the store or an adapter.                                                                                                                                                                                              | depcruise `module-controller-no-data`                                        |
| Only a file in `data/` imports the store.                                                                                                                                                                                                                   | depcruise `module-store-through-data`                                        |
| `data/` does not import a controller, a service or `src/server/routes/`.                                                                                                                                                                                    | depcruise `module-data-bottom`                                               |
| A schema file imports no Node built-in module, no controller, service, dto or utils file and no other module.                                                                                                                                               | depcruise `module-schema-shape-only`, `module-schema-no-io`                  |
| A dto file holds zod schemas or response shapes. It does not import a controller, a service, `data/` or the store.                                                                                                                                          | depcruise `module-dto-schema-only`                                           |
| A utils or types file does not import a controller, a service, `data/` or the store.                                                                                                                                                                        | depcruise `module-utils-types-leaf`                                          |
| A service does not import a controller or `src/server/routes/`.                                                                                                                                                                                             | depcruise `module-service-no-http`                                           |
| A service file or a file in `data/`, `dto/`, `types/` or `utils/` does not import express or child_process.                                                                                                                                                 | oxlint `no-restricted-imports`                                               |
| No import cycle.                                                                                                                                                                                                                                            | depcruise `no-circular`                                                      |
| A module file does not import web code, `bootstrap/` or `routes/`. Web code does not import a module.                                                                                                                                                       | ESLint `boundaries` element `server-module`                                  |
| A controller does not import `exec`, `git` or `tmux`.                                                                                                                                                                                                       | ESLint `boundaries` file category `module-controller`                        |

Temporary exception: `src/server/modules/chats/chats.controller.ts` (file category `chats-controller`) can import the four route files `session-input.route.ts`, `session-model.route.ts`, `session-stream.route.ts` and `session-transcript.route.ts` (file category `session-routes`). It uses six helpers from them: `inputBodySchema`, `choiceBodySchema`, `requestIdSchema`, `answerSchema`, `pageQuerySchema` and `serveTranscriptStream`. The sessions move (move 17) moves these helpers out of `src/server/routes/` and removes the two categories and their policy from `eslint.config.ts`. No other module file can import `src/server/routes/`.

The rules that no check can enforce are in the `backend-*.md` rule files of `.claude/rules/`, one file for each layer and one for each legacy folder.

## Reference conventions and the differences

The structure follows the NestJS feature module (one folder for each feature with a controller, a service and DTO classes) and the component structure of Node.js Best Practices (section 1.1, one folder for each business component, and section 1.2, the three tiers entry-points, domain and data-access).

| Item             | NestJS                         | Node Best Practices | Dispatch                                                | Reason                                                                                |
| ---------------- | ------------------------------ | ------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Module wiring    | `<name>.module.ts` with DI     | none                | `index.ts` exports, `routes/index.ts` mounts            | Dispatch has no DI container. An ES module export is the public surface.              |
| Route table      | decorators on the controller   | entry-points tier   | `Router()` calls in `<module>.controller.ts`            | Express has no decorators. The controller holds the path, the zod parse and the call. |
| Input validation | DTO class and `ValidationPipe` | entry-points tier   | `dto/<module>.request.dto.ts` with zod                  | The repository uses zod and `parseOrThrow` already.                                   |
| Output shape     | response DTO class             | none                | `dto/<module>.response.dto.ts` with TypeScript types    | A type costs nothing at run time and the compiler checks each handler.                |
| Tiers            | files in one folder            | three subfolders    | controller and service in the root, `data/` for storage | The data tier is a folder, so one path pattern finds every store access.              |
| Data access      | TypeORM repository and entity  | data-access tier    | `data/<module>.repository.ts` and `<module>.schema.ts`  | The board store is one writer. A repository is a view of that writer for one module.  |

## The store split

`store/board.store.ts` (5,440 lines) is one class, `BoardStore`. It keeps the board state in memory, writes it through `store/board-db.ts` to SQLite and sends the snapshot to SSE clients. `store/board-repository.ts` is the interface of that class.

The split has two steps.

1. Each module move adds `data/<module>.repository.ts` and `data/<module>.schema.ts`. The repository calls the `boardRepository` methods of that module. The schema exports the row types of that module. Example: `modules/push/data/push.repository.ts` calls `addPushSubscription`, `removePushSubscription`, `listPushSubscriptions` and `setPushoverMissing`, and `push.schema.ts` exports `PushSubscriptionRow`. The store file does not change. A test can still install `fakeBoardRepository`.
2. When every module has its repository, the method bodies move from `BoardStore` into the repositories, and the row types move into the schema files. The store keeps a small core in `shared/store/`: the database handle, the in-memory state, the single write path and the snapshot emitter. Each repository gets the core and owns its tables. The `BoardRepository` interface gets smaller with each module and then goes.

Step 1 changes no behaviour and causes no conflict in the store file. Step 2 starts only after the moves, because each body move changes `board.store.ts`.

## Move method

One pull request moves one module. The pull request has these commits:

1. The pure move. Run `node scripts/move-files.mjs <from> <to> [<from> <to> ...]`. The script runs `git mv` and rewrites each import with the TypeScript language service rename. Delete the moved paths from `scripts/server-layout-legacy.txt`. Fix the paths that `npm run doc-drift` reports. Do not change a test. `git diff -M --stat` must show each file as a rename.
2. The module shape. Merge the route file into the controller, add `data/`, the dto files and an `index.ts` in each folder, and point the importers outside the module at `index.ts`. No behaviour change: the moved tests stay the same and pass.
3. The checks. `npm run depcruise` applies the module rules to the new folder at once, because the rules match every path under `src/server/modules/`.

Gates for each move: `npm run check`, `npm run lint:typed`, the visual suite with 0 changed baselines, and a call to each route of the module on an isolated instance started from the packed build.

The example move is `push` (commits on LOCAL-285).
