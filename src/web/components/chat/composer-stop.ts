export interface StopKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
}

/**
 * Whether a key press stops the running turn.
 *
 * @remarks Ctrl+C stops only with nothing selected, so the copy shortcut of a selection keeps working. Cmd+C is never a stop key.
 */
export function isStopKey(event: StopKeyEvent, hasSelection: boolean): boolean {
  if (event.isComposing || event.defaultPrevented) return false;
  if (event.key === "Escape") return true;
  return (
    event.key.toLowerCase() === "c" &&
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !hasSelection
  );
}

/** Put the given back message before the draft, each on its own line. */
export function mergeRestore(restoreText: string, draft: string): string {
  return draft === "" ? restoreText : `${restoreText}\n${draft}`;
}

/**
 * The attachments of the last send that belong to a given back message.
 *
 * @remarks The server returns text only. The composer matches the last sent text, so a message the composer did not send never gets attachments.
 */
export function attachmentsToRestore<T>(
  restoreText: string,
  last: { text: string; items: T[] } | null,
): T[] {
  if (last === null || last.text === "") return [];
  return restoreText === last.text || restoreText.startsWith(`${last.text}\n`)
    ? last.items
    : [];
}
