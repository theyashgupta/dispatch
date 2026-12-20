import type {
  ApplyChoice,
  Card,
  SessionRef,
  SessionTurnState,
  SupervisorState,
} from "../../../shared/types.js";

export interface PlanSession extends SessionRef {
  accountId: string;
  turn: SessionTurnState;
  lost: boolean;
  legacy: boolean;
}

/** The turn state of a chat-view session, which has no pane: its stored state and its process decide. */
export function chatTurnState(
  state: SupervisorState | undefined,
  busy: boolean,
): SessionTurnState {
  if (state === "usage_limit_wait") return "limit";
  return busy ? "busy" : "idle";
}

/**
 * True when a header switch counts and moves a session: its card is open, or its process is live.
 *
 * @remarks The dialog count and the move set both call this, so they stay the same set. A stopped
 * chat session on an open card passes, because it must move after a service restart.
 */
export function switchesWithCard(
  card: Pick<Card, "column">,
  live: boolean,
): boolean {
  return card.column !== "done" || live;
}

interface SessionPlan {
  move: SessionRef[];
  queue: SessionRef[];
  skip: (SessionRef & { reason: "same" | "lost" | "legacy" | "busy" })[];
}

/**
 * Plan which running sessions an account switch moves now, queues, or leaves alone.
 *
 * @remarks A session on the target, a lost session and a legacy session are
 * skipped under every other choice. An `unknown` turn reads as busy, because Claude must never be
 * stopped at an unproven safe point.
 */
export function planApply(
  sessions: readonly PlanSession[],
  choice: Exclude<ApplyChoice, "none">,
  targetId: string,
): SessionPlan {
  const plan: SessionPlan = { move: [], queue: [], skip: [] };
  for (const s of sessions) {
    const ref = { cardId: s.cardId, sessionId: s.sessionId };
    if (s.accountId === targetId) plan.skip.push({ ...ref, reason: "same" });
    else if (s.lost) plan.skip.push({ ...ref, reason: "lost" });
    else if (s.legacy) plan.skip.push({ ...ref, reason: "legacy" });
    else if (s.turn === "idle" || s.turn === "limit") plan.move.push(ref);
    else if (choice === "all") plan.queue.push(ref);
    else plan.skip.push({ ...ref, reason: "busy" });
  }
  return plan;
}
