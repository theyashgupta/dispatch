import type { Card, Session } from "../../../shared/types.js";

/**
 * True when the memory floor may exit Claude in this session of the card.
 *
 * @remarks A card is finished in Agent done or Done, or when its loop engine is closed in any column.
 * An open engine always keeps Claude. A session at `needs_input` waits for an answer. A stream
 * session qualifies only while no terminal is open on it, since its child is stopped, not exited.
 */
export function floorReleasable(
  card: Card,
  session: Session,
  starting: boolean,
): boolean {
  const engine = card.loopProgress?.engine;
  const engineOpen = engine?.active === true && !engine.closed;
  const finished =
    card.column === "agent_done" ||
    card.column === "done" ||
    (engine != null && !engineOpen);
  return (
    finished &&
    !engineOpen &&
    (session.runtime === "stream"
      ? session.tmuxSession == null
      : session.tmuxSession !== undefined) &&
    session.state !== "released" &&
    session.state !== "needs_input" &&
    !card.paused &&
    !starting
  );
}
