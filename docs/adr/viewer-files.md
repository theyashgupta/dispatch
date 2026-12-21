# Restrict Markdown links to workspace files

Status: accepted

## Context

The client opens links from terminal text. The file route behind the shared `/api` guard must enforce the access limit.

## Decision

Get the configured workspace root, board session folders and live session paths for each request.
Do not cache the roots or change the live session records.
Resolve the requested path and each root before comparison so that symbolic links and `..` cannot bypass the check.
Check the Markdown extension again on the resolved path.

Return 404 for a path outside the roots and for file lookup failures.
A different status could reveal whether a file exists outside the allowed folders.
An allowed file above the size limit returns 413.

Open the file with `O_NONBLOCK`. A FIFO with a Markdown name could otherwise block the handler and a libuv worker indefinitely.
Use the same descriptor for the type check, size check and read so that a path change cannot substitute another file.

## Consequences

A directory can still change to a symbolic link after the path check and before the file opens.
To close this race, apply `O_NOFOLLOW` to each path component.

Code: `src/server/routes/viewer.route.ts` (`viewerRouter`).
