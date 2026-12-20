# Identify durable global installations from the module path

Status: accepted

## Context

The source and build folders have different layouts.

The npm command path can still name a symbolic link.
An nvm global root can occur below the home directory.

## Decision

Find the package root from the module location for the LaunchAgent entry.

Inspect the resolved module path.
Match the global directory within the path.
Limit the npm updater to npm global layouts.
For LaunchAgent repair, also accept global pnpm and yarn roots.
Exclude project dependencies and disposable package caches.

## Consequences

The agent needs an absolute path that launchd can run directly.

The LaunchAgent avoids copies that can disappear without an uninstall.
The updater uses the npm installation layout.

Code: `src/server/services/orchestration/update.ts` (`detectInstallMode`, `isPackagedInstall`),
`src/server/services/orchestration/service.ts` (`resolveCliEntry`).
