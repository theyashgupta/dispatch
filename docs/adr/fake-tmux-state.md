# Script fake tmux sessions with state files

Status: accepted

## Context

Tests put fake `tmux` and `ps` commands on the isolated PATH.
A test scripts how a pane answers its keys.

## Decision

Use files in the returned `state` directory to steer the fakes.
Use `pane` or `pane.<name>` for the capture.
Each nonliteral key send moves the first `next.<name>.<n>` file to `pane.<name>`.

Use `legacy` to hide the shell marker.
Use `dead.<name>` to end one session.
Use `dead-once.<name>` to report the session as gone for one `has-session` call.
Use `stuck` to prevent a return to the shell after `/exit`.
Use `at-prompt` to start with the shell in the foreground.
Use `cooked` for a pane tty in cooked mode.

## Consequences

The `C-l` key leaves a bare prompt unless `no-clear` exists.
A resume or bare permission bypass launch blanks the pane for one capture unless `sticky` exists.
The launch restores the pane or uses the screen in `launched`.
A resume with a `missing-` ID shows the no-conversation error.
The fake copies the file that `FAKE_TRUST_PROBE` names to `trust-at-launch` at launch.
The `launch-once` file opens a dialog until Escape.
The `after-escape` file adds one more dialog before the shell.

Code: `src/server/test-support/fake-tmux.ts` (`installFakeTmux`).
