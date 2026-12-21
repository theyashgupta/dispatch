# Keep submitted secrets out of parse errors

Status: accepted

## Context

V8 can quote submitted bytes in a parse error.
Express can send the message to the client and write it to standard error.

## Decision

Handle API parse errors after the JSON parser and before the router.
Cover every route that shares the parser.
Put smaller or larger route limits first because the first parser consumes the body.
Check for entity errors after the router as well.
The verification form uses a separate parser.
An oversized form raises a size error.

## Consequences

A syntax check alone would miss the form error and expose the default error page.

Code: `src/server/bootstrap/index.ts` (`jsonBodyErrorHandler`, `apiJsonParseErrorHandler`).
