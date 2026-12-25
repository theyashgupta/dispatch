# Store the first chat message under the chat id

Status: accepted

## Decision

Check folder trust and admission before creating the chat. Use the chat id as
the first queue id so the chat can open as soon as the message is stored.
A refusal before storage saves a failed text row. If the files cannot be
preserved or the queue write fails, Create fails and the composer keeps the input.
A failed launch leaves the row for an explicit retry. An early exit can mean
delivery is unknown. Check the transcript before sending again.

At startup copy a legacy failed first message into the queue before clearing
the old field. An existing id wins, including a delivery or removal receipt.
Log and clear a files-only failure because the old record held no file data.
Ticket drafts read failed text from the queue. The page and stream status
ignore the legacy field.

## Consequences

The page caches the first text until the queue or transcript shows it.
A row can leave the list before the transcript catches up. Keep its copy
until a user event arrives or the receipt confirms removal.

After a lost reply, lock the composer and retry the original id, text and
files. A stored receipt completes the original send and preserves later
edits. Removal and final refusals (400, 404, 413) unlock the draft for a
new send. A final refusal shows the reason. While a write is in
flight, a receipt with no row returns `still-storing` so the page keeps
polling.

Save the id, text and presence of files in session storage before the
request. Reopening the chat checks the receipt before allowing another
send. Ignore a missing row while the tab still has a POST open for that
id. Keep the saved id until the composer consumes the receipt, even if a
question temporarily disables the composer. A stored row clears the
submitted text, including when files were attached. A missing row releases
the draft with a fresh id on the next Send. File bytes stay in memory only.
When an unstored draft had files, ask the user to attach them again. The server forgets
an id after 50 later messages.

Keep a migrated text in the old field for rollback until delivery or removal.
A temporary SQLite trigger clears it in the same write. A later chat snapshot
cannot restore it. The trigger exists only on the new version's connection.
An older build deletes open plain chat rows on startup.
