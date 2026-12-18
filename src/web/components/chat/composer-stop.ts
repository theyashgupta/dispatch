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
  if (restoreText === "") return draft;
  return draft === "" ? restoreText : `${restoreText}\n${draft}`;
}

/**
 * The attachments of the last send that belong to a given back message.
 *
 * @remarks A dropped queue can put the last send at either end. Empty text identifies a file-only send.
 */
export function attachmentsToRestore<T>(
  restoreText: string | null,
  last: { text: string; items: T[] } | null,
): T[] {
  if (last === null || restoreText === null) return [];
  if (restoreText === last.text) return last.items;
  if (last.text === "") return [];
  return restoreText.endsWith(`\n${last.text}`) ||
    restoreText.startsWith(`${last.text}\n`)
    ? last.items
    : [];
}

export const STOP_REPEAT_MS = 2000;

/**
 * What the chat does with a key press.
 *
 * @remarks A stop key shortly after a stop is swallowed even when the turn already ended, so a second Escape sends no second stop and never reaches the side panel that closes on Escape. A request panel keeps Escape for itself.
 */
export function stopKeyAction(
  event: StopKeyEvent,
  state: {
    running: boolean;
    msSinceStop: number;
    hasSelection: boolean;
    requestOpen: boolean;
    menuOpen: boolean;
    fromTextarea: boolean;
  },
): "stop" | "swallow" | "pass" {
  if (state.menuOpen && state.fromTextarea) return "pass";
  if (!isStopKey(event, state.hasSelection)) return "pass";
  if (state.requestOpen && event.key === "Escape") return "pass";
  if (state.msSinceStop < STOP_REPEAT_MS) return "swallow";
  return state.running ? "stop" : "pass";
}
