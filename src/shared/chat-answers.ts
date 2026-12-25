import type { ChatEvent } from "./transcript-events.js";

/** @remarks Adapted from T3 Code. A tool can follow the final answer, so wait for a turn boundary. */
export function finalAnswerIds(
  events: readonly ChatEvent[],
  active: boolean,
): ReadonlySet<string> {
  const ids = new Set<string>();
  let last: Extract<ChatEvent, { type: "assistant" }> | undefined;
  function finishTurn() {
    if (last && (!last.partial || last.ended) && last.text.trim())
      ids.add(last.id);
    last = undefined;
  }
  for (const event of events) {
    if (event.parent !== undefined) continue;
    if (event.type === "user") finishTurn();
    if (event.type === "assistant") last = event;
  }
  if (!active) finishTurn();
  return ids;
}
