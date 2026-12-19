# Keep Inbox actions across source polls

Status: accepted

## Context

A search can return an item after the user or the server resolved it.

## Decision

Keep user state and card links on refresh.
Merge metadata for append sources and replace it for snapshots.
Only a complete snapshot can close missing rows.
Exclude dismissed rows.
A manual state clears automatic resolution so a later pull cannot reverse it.
Ignore results from a fetch that began before resolution.
A later result can reopen a closed item.
Keep merged items final.
Check for changes before saving repeated detail reads.

Show an expired snooze as unread and save the change on the next write.
Save promotion and its card link together.
Reuse the card while it exists.
Do not reopen or snooze a promoted item because it would appear beside its card.
Keep the context whole when limiting the description.
Disable status markers because the pane parser can read provider text at kickoff.

## Consequences

A delayed result cannot create a second action for the same promotion.

Code: `src/server/store/board.store.ts` (`upsertItems`, `setItemState`, `resolveItem`, `closeCardPrs`, `snoozeItem`, `promoteItem`),
`src/server/store/items.ts` (`wakeItem`, `withState`, `applyItemUpserts`, `buildPromotedCard`).
