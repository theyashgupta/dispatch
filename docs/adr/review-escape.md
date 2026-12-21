# Handle Escape in the top review layer first

Status: accepted

## Context

Radix gives Escape only to the top layer.
A new dialog becomes the top layer one update after it appears.
The detail sheet can receive Escape during that interval.
The sheet handles Escape during document capture, before the chat listener runs.
Window listeners run in mount order.

## Decision

Give an open dialog, popover or menu the first chance to handle Escape.
If the sheet receives Escape while a dialog opens, send the key again on the next frame.
Stop after ten frames.
Hidden tabs delay frames, so discard a replay after 300 ms.

Use window capture for chat and comment edits.
Inside chat, close chat before canceling an edit.
When chat fills the narrow sheet, use its position because focus can leave chat when the toggle disappears.
Let an open request panel keep the key.
Cancel a comment edit before closing the detail.

## Consequences

The detail stays open over a draft.
Wait until event dispatch ends before returning to the list.
Return only if no listener called `preventDefault`.

Code: `src/web/modules/pull-requests/hooks/use-pr-shortcuts.ts` (`usePrBackKey`, `passEscapeToDialog`, `useCaptureEscape`, `useEditEscape`, `useChatEscape`).
