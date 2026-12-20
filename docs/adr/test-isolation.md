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

## Consequences

Fetch mocks still match the provider hosts.
Inherited variables cannot direct the fake to the live account folder or the live board.
The zsh first-run wizard cannot consume the launch line on Linux CI.

Code: `src/server/test-support/fixtures.ts` (`isolateEnv`, `isolateTmuxEnv`).
