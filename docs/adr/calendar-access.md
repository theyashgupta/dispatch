# Share calendar permission requests

Status: accepted

## Context

A status poll must never open a permission prompt.
A second cache invalidation can discard a timeout result.

## Decision

Share one request between Check access and Connect.
Invalidate once for callers that join a request.
Ignore results from an older generation.
Cache unknown on a failed permission read.
Report missing titles only after a successful list with access.
Use the same URL resolver for status and connection.
Use only the cached permission in iCal mode.
After a grant on an enabled Mac connection, wait up to five seconds for a poll.

## Consequences

A timeout remains visible on the next status read.
A calendar list failure cannot hide the permission result.

Code: `src/server/services/orchestration/calendar.ts` (`invalidatePermission`, `missingTitles`, `refreshPermission`, `currentPermission`, `requestAccessOnce`, `calendarStatus`, `checkCalendarAccess`, `recordAccessCheck`).
