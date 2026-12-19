# Keep xterm out of shared dependencies

Status: accepted

## Context

The server does not install xterm.

## Decision

Mirror the `ITheme` colors in shared types.
Supply the fixed cursor and weight options with the resolved colors.

## Consequences

The client can use the theme with its own font family and size from the appearance settings.

Code: `src/shared/types.ts` (`TerminalTheme`, `TerminalThemeResponse`).
