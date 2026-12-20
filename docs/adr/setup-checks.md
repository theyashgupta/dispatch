# Keep setup checks advisory

Status: accepted

## Context

The setup wizard, boot process and doctor share the same checks.

## Decision

Show Node, storage and binary problems without blocking boot.
Offer installation on confirmation only for tmux, ttyd and Git.
Show instructions only for Claude.
Test the Linear key before writing it.
Never log or return the key.
Refuse a second setup when a key exists to prevent a second poller.
Map each permitted installation target to fixed arguments on the server.
Run without privilege escalation.
Check installation mode again on update.
Accept only a global installation.
Select the package on the server.

Check storage without quarantine.
Use fixed argument arrays without a shell.
Keep the macOS Git installer command separate from the Xcode hint.
Probe known installation prefixes after each attempt because PATH can be stale.
Check cloudflared only on tunnel enable.
Most Linux distributions omit it from their default repositories.
Show instructions for it.

## Consequences

Supply hints only for missing binaries.
Return a null command if the binary has no installation action or the system has no package manager.
Use the hint in that case.

Code: `src/shared/types.ts` (`PrerequisiteStatus`, `SetupChecks`),
`src/server/routes/setup.route.ts` (`setupRouter`),
`src/server/routes/update.route.ts` (`updateRouter`),
`src/server/services/infra/preflight.ts` (`installArgv`, `probePreflight`, `checkCloudflaredPresence`, `runInstall`).
