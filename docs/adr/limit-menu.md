# Exclude paid options from limit actions

Status: accepted

## Context

Scrollback can contain old menus and numbered lists.

## Decision

Read below the last input line.
Start each menu at one.
Require a title and a known row or an exact stop or wait label.
Use cursor index -1 when no pointer appears.
Check the chosen text again for credits.
Use Escape to cancel the first form of the limit prompt.

## Consequences

Arrows can cross a paid row because Enter selects only the current row.

Code: `src/server/services/domain/limit-surface.ts` (`lastMenu`, `parseLimitSurface`, `limitChoice`, `planLimitKeys`).
