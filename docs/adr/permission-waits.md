# Restore the previous marker after a permission wait

Status: accepted

## Context

A restart clears memory.
A cancellation can arrive before the open write finishes.

## Decision

Recover a wait from the stored marker in Needs input.
Do not rebuild a wait during close.
Keep the original marker across consecutive dialogs.
Identify the tool run by call.
Send only the tool name in a new notice for each dialog.
End the hold before the first wait.
Wait for the open write before restoring the marker.
Keep an earlier open question in place.
Clear its marker when the question ends.

## Consequences

A close cannot drop the next dialog.
An old question cannot block a move by another session.

Code: `src/server/modules/card-status/permission-wait.service.ts` (`permissionWaitOf`, `openPermissionWait`, `closePermissionWait`, `endQuestion`).
