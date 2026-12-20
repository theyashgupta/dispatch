type Json = Record<string, unknown>;

const INTERRUPT_MARKER = /^\[Request interrupted by user[^\]]*\]\s*$/;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function blocksOf(entry: Json): Json[] {
  const message = entry.message;
  if (!isObject(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isObject);
}

/**
 * True when a text is the user entry that Claude Code writes when a turn is stopped.
 *
 * @remarks The one marker check of the server: the turn end, the chat mapper and the interrupt read all use it.
 */
export function isInterruptMarker(text: string): boolean {
  return INTERRUPT_MARKER.test(text.trim());
}

function isInterrupt(entry: Json): boolean {
  const message = entry.message;
  if (!isObject(message)) return false;
  if (typeof message.content === "string") {
    return isInterruptMarker(message.content);
  }
  return blocksOf(entry).some(
    (b) =>
      b.type === "text" &&
      typeof b.text === "string" &&
      isInterruptMarker(b.text),
  );
}

/**
 * True when the main chain of a transcript tail shows an ended turn.
 *
 * @remarks The last conversation entry must be an `end_turn` assistant message or the user interrupt
 * marker, with every `tool_use` answered. Sidechain entries belong to subagents and are skipped. A
 * line that does not parse makes the answer false, so a doubt never reads as idle.
 */
export function transcriptTurnEnded(lines: string[]): boolean {
  const open = new Set<string>();
  let last: Json | null = null;
  for (const line of lines) {
    if (line.trim() === "") continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return false;
    }
    if (!isObject(entry) || entry.isSidechain === true) continue;
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    for (const block of blocksOf(entry)) {
      if (block.type === "tool_use" && typeof block.id === "string") {
        open.add(block.id);
      } else if (
        block.type === "tool_result" &&
        typeof block.tool_use_id === "string"
      ) {
        open.delete(block.tool_use_id);
      }
    }
    last = entry;
  }
  if (last === null || open.size > 0) return false;
  if (last.type === "user") return isInterrupt(last);
  const message = last.message;
  return isObject(message) && message.stop_reason === "end_turn";
}
