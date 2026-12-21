# Keep one visible notification per card

Status: accepted

## Context

A push and an open tab can report the same card.
The browser can revoke permission if a push shows nothing.

## Decision

Use the card ID as the notification tag in both paths.
Show a generic notification for malformed data.
Give it a fixed tag, an empty card ID and the scope URL.
Route the click even if the browser refuses focus.
Omit the fetch listener because it would route every navigation and resource request through the worker.

## Consequences

The browser combines notifications for the same card.
Repeated malformed pushes share one notification that opens or focuses the app.

Code: `src/web/public/sw.js` (`push`, `notificationclick`).
