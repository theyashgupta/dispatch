# Isolate the test environment before imports

Status: accepted

## Context

`paths.ts` reads the environment once.
The tmux adapter computes its server label from `DISPATCH_DIR` at import time.
Each fake `claude` process inherits the account and hook variables from the shell.

## Decision

Set the test paths before you import the module under test.
Clear the provider API overrides and the account and hook variables.
Set up the private tmux server environment before the first import of `shared/tmux/tmux.js`.
Put empty zsh startup files in the isolated home folder.

For visual tests, set `HOME` to a folder in the seed directory.
Point the usage URL at a closed loopback port.
Remove the shell variables with the prefixes `DISPATCH_`, `CLAUDE_` and `ANTHROPIC_`.
Remove the tmux variables and `NODE_ENV` from the parent environment.
Set the memory sample path to a file that does not exist.

## Consequences

Fetch mocks still match the provider hosts.
Inherited variables cannot direct the fake to the live account folder or the live board.
The zsh first-run wizard cannot consume the launch line on Linux CI.

No usage request leaves the machine.
Screenshots omit the memory line on all platforms.
Test processes must set `DISPATCH_TEST_SECURITY_BIN` to an absolute stub path and keep credential files and their config directories under the resolved temporary directory.
Visual and end-to-end servers also put a stub first on `PATH` so production builds use it instead of the macOS keychain.

Code: `src/server/test-support/fixtures.ts` (`isolateEnv`, `isolateTmuxEnv`).
Code: `tests/visual/seed.mjs` (`boot`).
