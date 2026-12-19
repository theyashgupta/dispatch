---
paths:
  - "src/server/shared/**"
---

# Shared server code (`src/server/shared/`)

## What shared code IS

`src/server/shared/` holds the code that two or more modules use: errors, input parse, exec, tmux, git, Claude CLI files, config and paths.
Shared code is a base layer. It imports no feature module and no store.
Each folder has an `index.ts`. `docs/standards/backend-modules.md` has the target tree.

## Folders

| Folder    | Files                                                                                        |
| --------- | -------------------------------------------------------------------------------------------- |
| `http/`   | `error-handler.ts`, `loopback.ts`, `parse-input.ts`, `schema-primitives.ts`, `user-fetch.ts` |
| `errors/` | `errors.ts`, the typed HTTP errors                                                           |
| `exec/`   | `exec.ts` (the subprocess chokepoint), `process-tree.ts`                                     |
| `binary/` | `resolve-binary.ts`                                                                          |
| `tmux/`   | `tmux.ts`, `status-line.ts`                                                                  |
| `git/`    | `git.ts`, `gh.ts`                                                                            |
| `claude/` | `claude-cli.ts`, `claude-trust.ts`, `claude-usage.ts`                                        |
| `config/` | `config-holder.ts`, `hook-settings.ts`, `paths.ts`                                           |
| `utils/`  | `ttl-cache.ts`                                                                               |

## Belongs here

- A helper, an adapter or a type that two or more modules use.
- A new file in the folder that matches its subject. A file with no matching folder can be in the root of `shared/`.
- `index.ts` in each folder, with the exports that code outside the folder uses.

## Does NOT belong here

- Code that one module uses -> that module.
- An import of a feature module, a legacy feature file or the store -> none. Move the function to its feature.
- A store read or write -> `data/` of a module.
- A business decision -> a service.

## Conventions

- A file outside a folder imports that folder through its `index.ts`.
- A file in a folder imports its siblings directly, not through its own `index.ts`.
- `config/paths.ts` imports `store/data-dir.ts`. That file is the platform data folder, not the board store. It is the one allowed store path.
- Run each subprocess through `exec/exec.ts`. Lint enforces this.
- A route does not import `exec/`, `git/` or `tmux/`. ESLint `boundaries` enforces this.
- A file in `shared/` does not import `src/server/modules/`, also not through an `index.ts`. The depcruise rule `shared-no-module` enforces this.
- Put `<name>.test.ts` beside the file that it tests.

## Exemplars

- `src/server/shared/http/parse-input.ts` with `parse-input.test.ts`: a small helper with its test beside it.
- `src/server/shared/exec/index.ts`: a folder index with named exports.

## Legacy modules

`src/server/routes/parse-input.ts` keeps `parseBoardBody` (boards) and `canonicalCardParam` (store). They move with the boards and cards modules.
`config/config-holder.ts` (547 lines) has setters for 12 modules. Do not add a setter for one module. Put it in that module, and write the key with `patchConfig`. The exemplar is `saveChatSettings` in `modules/chats/chats.service.ts`.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
