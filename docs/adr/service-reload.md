# Repair the LaunchAgent file before reload

Status: accepted

## Context

The service can run from a different folder and environment than the installer.
The default launchd path lacks required tools.
A restart with `kickstart` leaves the old arguments in memory.

## Decision

Resolve the absolute built entry from the module location.
The process argument can still name the npm link.
Escape XML values because paths can contain an ampersand.
Compare only the Node path and CLI entry.
Keep the installed port choice and search path.
A shell can have a different path on each repair.
Refuse a missing build or a disposable npm cache entry.
At boot, repair only a packaged install and keep the installed Node path.
Only an explicit restart or install can change that path.
A boot reload would stop the agent that runs the repair.

Unload before installation to allow a repeat install.
Ignore an absent job.
Bound each launchctl call because a retry limit cannot stop a hung call.
Wait for removal before loading again.
An early load can fail and leave the job absent.
Check the job with `print` after a confirmed unload.
The load exit code alone can report either result in error.
If the unload wait expires, still try the load.
Require both a zero exit code and a visible job in that case.

## Consequences

A visible job alone can be the old job.
An explicit restart reloads the file even after a boot repair.

Code: `src/server/services/orchestration/service.ts` (`buildPlist`, `reloadService`, `healServicePlist`, `installService`, `restartService`).
