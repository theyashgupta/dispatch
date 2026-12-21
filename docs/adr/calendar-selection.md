# Save calendar selections by title

Status: accepted

## Context

Calendars with the same title share one selection.
A Mac can have more than 50 calendars.

## Decision

Show the first calendar for each title.
Omit the selection until the list loads.
For a first save with the default selection, send an empty list.
The reader treats it as all calendars except those it ignores by default.

## Consequences

Duplicate controls cannot change together.
A save before loading preserves the selection.
The default selection can exceed 50 calendars.

Code: `src/web/modules/connections/domain/calendar-selection.ts` (`uniqueChoices`, `settingsDraft`).
