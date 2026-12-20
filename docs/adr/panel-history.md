# Keep browser history in step with the takeover panel

Status: accepted

## Context

A call to `history.back()` also triggers a popstate event.
A new card can open before that event arrives.

## Decision

Count each back request from the panel.
Ignore the matching events.
Use the router index to detect a newer entry.
A push increases the index.
A replace keeps it.
Leave the panel entry in place after navigation.
Replace a stale `dspPanel` entry on mount after a reload.

## Consequences

Closing the panel cannot undo the newer navigation.
A delayed event cannot close the next card.
A reload does not require a second back request.

Code: `src/web/modules/detail/domain/panel-history.ts` (`panelHistoryLeft`, `panelHistoryPopped`),
`src/web/modules/detail/hooks/use-panel-history.ts` (`routerIndex`, `usePanelHistory`).
