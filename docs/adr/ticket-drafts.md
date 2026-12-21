# Limit the ticket draft process and validate its output

Status: accepted

## Context

Markdown can contain quotes and backslashes that require JSON escapes.
A child that ignores SIGTERM can block all later drafts.

## Decision

Keep the flags fixed.
Disable tools to skip the trust dialog.
Pass only the prompt as a request argument.
With images, send text and image blocks together on stdin.
Print mode requires verbose output for stream JSON.
Cancel on disconnect.
Escalate to SIGKILL after the grace period on cancellation or timeout.

Read the first exact Title and Description headers in order.
Reject missing or empty sections.
Reject the status marker at parse time and again at acceptance.
The user can edit the draft between these checks.

## Consequences

The route can release the request slot.
The parser can run without Claude.
The caller maps parse failures to the same 502 response.

Code: `src/server/services/orchestration/ticket-generate.ts` (`generateTicketDraft`, `parseTicketDraft`).
