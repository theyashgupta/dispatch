---
paths:
  - "src/server/adapters/**"
  - "src/server/sources/**"
---

# Legacy adapter folders (`src/server/adapters/` and `src/server/sources/`)

## What these folders ARE

`src/server/adapters/` and `src/server/sources/` are legacy folders for external I/O.
`adapters/` holds the subprocess chokepoint, tmux, git, gh, ttyd, the poller and other external calls. `sources/` holds the ticket source providers.
An adapter that two or more modules use goes to `src/server/shared/`. `docs/design/backend-module-map.tsv` gives the target module and layer of each file.
Do not add a file here. The `PreToolUse` hook and `scripts/server-layout.test.mjs` refuse a new file. The one exception is a `<name>.test.ts` beside a legacy `<name>.ts`.

## Belongs here

- Edits to the files that exist.
- External I/O that no route or service does directly.
- Ticket source providers and the source registry in `sources/`.

## Does NOT belong here

- A new adapter or provider file for two or more modules -> `src/server/shared/`.
- A new adapter or provider file for one module -> that module.
- External I/O for one module only -> a service of that module, through `shared/exec/exec.ts`.
- A business decision -> a service.
- A store write -> `data/` of a module, or the store writer.

## Conventions

- Run each subprocess through `shared/exec/exec.ts`: `run()` to capture and wait, `runInherit()` for foreground streams.
- Pass the arguments as an array. Do not use a shell. Do not build a command string.
- Import `node:child_process` only in the four named files of `docs/standards/code-review-rules.md`. Lint enforces this.
- The one typed shell line is SHELL-01 in `code-review-rules.md`. Do not add a second one.
- A call that works only on macOS has a stub or a test skip, so Linux CI passes.
- Resolve a path from external data and check that it stays in its root folder. CodeQL checks this in CI.
- To move a file out of these folders, follow the "Move method" of `docs/standards/backend-modules.md`.

## Exemplars

- `src/server/shared/exec/exec.ts`: the argv-only subprocess chokepoint with `run` and `runInherit`.
- `src/server/adapters/memory-sampler.test.ts`: a macOS-only test with a skip on other platforms.

## Legacy modules

Each file in these folders is legacy. `scripts/server-layout-legacy.txt` lists each path.
`adapters/image-proxy.ts` imports `shared/config/config-holder.ts`. It is a named exception. Do not copy it.

## No pattern fits?

STOP before you write code. Propose the pattern, agree, then update this rule file in the same PR.
