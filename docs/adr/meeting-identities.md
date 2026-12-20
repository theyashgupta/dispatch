# Identify meeting items by meeting, day and key

Status: accepted

## Context

Recurring meetings repeat action keys.
Different names can share a long prefix or have no ASCII letters.

## Decision

Group names without regard to case or spacing.
Include a hash of the full name in the slug.
Drop entries without a meeting line when grouping.
Use the fallback date for an invalid date.
Keep the first draft per key in each group.
Validate all drafts before writing.
Store notes after the items.
Keep the items if the notes write fails.

## Consequences

A repeat paste updates the same rows.
A later meeting gets new items even if the previous items are complete.

Code: `src/server/modules/meetings/meetings.controller.ts` (`createItemsHandler`),
`src/server/modules/meetings/utils/granola-actions.ts` (`groupByMeeting`),
`src/server/modules/meetings/utils/meeting-actions.ts` (`buildMeetingItems`, `meetingSlug`).
