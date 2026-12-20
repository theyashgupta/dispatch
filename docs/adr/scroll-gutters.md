# Reserve a gutter only for vertical scroll containers

Status: accepted

## Context

A stable gutter reserves space even on elements that only clip content.
The board owns its overflow and the page root never scrolls.

## Decision

Apply scrollbar width and colour globally.
Use `.scroll-stable-y` only on vertical scroll containers.
Leave the root gutter on automatic sizing.

## Consequences

Scrollbars do not cover card content.
Clipping containers and the window edge keep their full width.

Code: `src/web/styles/tokens.css` (`.scroll-stable-y`, `html`, `body`).
