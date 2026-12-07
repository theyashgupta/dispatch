# Sandbox guide

A sandbox is a throwaway Dispatch instance for a demo, a recording or a manual test. It has its own HOME, its own data folder, its own port and its own tmux server. It never touches the live board.

**Tmux rule: every sandbox or recording script unsets `TMUX` before its first tmux call and names its own server with `-L <label>` or `-S <socket>` on every stop.**

Why: a tmux client with no `-L` or `-S` takes its server from `$TMUX` before `TMUX_TMPDIR`. A script that runs inside a Dispatch session inherits `$TMUX`, so a bare stop reaches the default server (`/private/tmp/tmux-<uid>/default`) and ends every live Dispatch session. On 2026-12-06 a release sandbox did this seven times.

## Release demo sandbox

`scripts/release-sandbox.sh` starts a built tree with a stub `claude`, a fresh HOME under `$TMPDIR` (or `DISPATCH_SANDBOX_ROOT`) and a tmux server at `<sandbox>/tmux/tmux-<uid>/default`.

```sh
npm run build
scripts/release-sandbox.sh start "$PWD" 48850 demo
scripts/release-sandbox.sh seed 48850 3
scripts/release-sandbox.sh stop demo
```

- Use a free port above 48800. Never use the live board port.
- `stop` kills the sandbox server and then runs `tmux -S <sandbox socket> kill-server`.

## Script harnesses

- Node scripts under `scripts/` that boot a Dispatch server or call tmux run `isolateTmux()` from `scripts/tmux-sandbox.mjs` at module top. It deletes `TMUX`, points `TMUX_TMPDIR` at a private folder, returns the socket path for `-S`, and kills that server and removes the folder on exit. `mobile-term-101.mjs` and `panel-112.mjs` keep their own private `TMUX_TMPDIR` with the same rule.
- The e2e harness (`tests/e2e/harness/sandbox.ts`) gives each instance its own `-L` label.
- Unit tests use `TMUX_SERVER_ARGS` from `src/server/adapters/tmux.ts`, which is a private `-L` label outside the home instance.

`npm run tmux-socket` (part of `npm run check`) fails when a file calls `kill-server` or `kill-session` without `-L` or `-S`, or when a script under `scripts/` boots a Dispatch server or runs the `dispatch` CLI without `isolateTmux()` or `TMUX_TMPDIR`.
