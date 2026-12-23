import type { ChatEvent } from "../../../shared/transcript-events.js";

export interface Prompt {
  id: string;
  text: string;
}

/**
 * Keep the latest id so that loading older events does not shift a recall.
 *
 * @remarks Adapted from T3 Code's buildComposerPromptHistoryEntries.
 */
export function promptHistory(events: readonly ChatEvent[]): Prompt[] {
  const prompts: Prompt[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type !== "user" || event.parent !== undefined) continue;
    const text = event.text
      .trim()
      .replace(/(?:^|\n\n| (?=Attached files: \/))Attached files: [^\n]+$/, "")
      .trimEnd();
    if (!text || text === "[image]" || text === prompts.at(-1)?.text) continue;
    prompts.push({ id: event.id, text });
  }
  return prompts;
}

type ArrowEvent = Pick<
  KeyboardEvent,
  "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "isComposing"
>;

/**
 * Leave native movement alone on undefined and return to the untouched draft on null.
 *
 * @remarks Adapted from T3 Code's stepComposerPromptHistory and composerCommandKeyHandler.
 */
export function stepHistory(
  entries: readonly Prompt[],
  current: Prompt | null,
  event: ArrowEvent,
  box: Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd">,
  menuOpen: boolean,
  atVisualEdge: (edge: "start" | "end") => boolean = () => true,
): Prompt | null | undefined {
  if (
    menuOpen ||
    event.isComposing ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    box.selectionStart !== box.selectionEnd ||
    (!entries.length && current === null)
  )
    return;
  const index =
    current === null
      ? -1
      : entries.findIndex((entry) => entry.id === current.id);
  if (
    event.key === "ArrowUp" &&
    !box.value.slice(0, box.selectionStart).includes("\n") &&
    atVisualEdge("start")
  )
    return entries[index + 1];
  if (
    event.key === "ArrowDown" &&
    current !== null &&
    !box.value.slice(box.selectionEnd).includes("\n") &&
    atVisualEdge("end")
  )
    return entries[index - 1] ?? null;
}
