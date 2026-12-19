# Serve browser pages after the access gate

Status: accepted

## Context

The application embeds its own terminal.
Pane output can contain text from an attacker.
An installation path can contain hidden directories.

## Decision

Set frame headers first.
Allow frames from the same origin only.
Apply `nosniff` to all responses.
Mount the viewer after authentication and before production static files.
Express requires a named wildcard.
Make it optional to match `/viewer/`.
Serve deep links after the API.
Exclude API requests and the event stream.
Use the root option so the file handler checks only the relative path for hidden files.
Redirect board paths to the hash route because asset URLs are relative.

## Consequences

Keep the index and service worker out of the immutable cache.
Otherwise an installed client can miss a service worker fix.

Code: `src/server/bootstrap/index.ts` (`spaFallback`, `frameGuardHeaders`),
`src/server/routes/viewer-page.route.ts` (`viewerPageRouter`).
