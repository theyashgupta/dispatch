# Keep each client’s board window across broadcasts

Status: accepted

## Context

EventSource retries a failed connection indefinitely.
A REST request has no persistent connection.

## Decision

Reject an invalid REST limit.
Use the default page size for an absent or invalid stream limit.
Store the window on connection.
Build one frame per board and limit on each change.

## Consequences

Tabs with equal windows share a frame.
Clients that load more cards keep their larger windows.

Code: `src/server/routes/board.route.ts` (`getBoard`),
`src/server/routes/sse.route.ts` (`sseHandler`, `broadcastChange`).
