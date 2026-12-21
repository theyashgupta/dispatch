# Preserve child process output on failure

Status: accepted

## Context

Cards show the error output from Git and tmux.
A probe can also return useful output on failure.
For example, `lsof` can exit with status 1 and valid output if a process in its PID list has exited.

## Decision

Keep the output strings from the rejection of the Node 22 promisified `execFile` call.
Use a numeric code for an exit status and a string such as `ENOENT` for a failure to start.
This lets a caller distinguish output it can parse from a missing program.
A replacement that drops `stderr` would leave card errors blank.

Add account settings such as `CLAUDE_CONFIG_DIR` to the inherited environment.
Send progress chunks to the callbacks before exit.
Close standard input after the stream JSON request.
Handle input errors separately because a child can exit before it reads a large request.
An unhandled `EPIPE` outside the awaited promise can stop the server.

Enable kill escalation for children such as headless Claude drafts that can ignore SIGTERM on cancellation or timeout.
With escalation active, wait for exit before releasing the guard so a replacement cannot overlap the old process.

## Consequences

The performance harness can measure Git, tmux and ttyd calls at `run` without changes to each adapter.
Keep recording off unless `DISPATCH_PERF_EXEC` is set to `1`.
Limit the recorded command to its name and first two arguments.
Never record the working directory. Keep paths, branch names and tokens out of the report.

Code: `src/server/shared/exec/exec.ts` (`run`, `registerPerfExecDump`).
