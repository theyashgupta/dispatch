# Check real paths before using chat folders

Status: accepted

## Context

A link can point to the root or redirect a delete to another folder.

## Decision

Resolve the selected folder before the root check.
Accept a board folder only on an exact real path match.
Require confirmation for an untrusted folder outside the board repositories.
Treat an unknown account as untrusted.
Check trust before scanning project settings.
Restrict scratch counts and deletion to the real Dispatch folder and the matching chat ID.
Reject links.
Treat a missing scratch folder as owned.

## Consequences

A missing folder has no link to follow.
Report zero for an unreadable folder that deletion removes.
Reserve null for a folder that stays.
Keep the conversation file for CLI resume.

Code: `src/server/modules/chats/chat-stream.service.ts` (`claudeTrusts`),
`src/server/modules/chats/chats.service.ts` (`ownScratchFolder`, `deleteChat`, `chatScratchFiles`, `pickedFolder`, `assertFolderTrusted`).
