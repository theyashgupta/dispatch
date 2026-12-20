import type { SessionTurnState } from "../../../../shared/types.js";

const TURN_LABELS: Record<SessionTurnState, string> = {
  idle: "Idle",
  busy: "Working",
  limit: "At usage limit",
  unknown: "Unknown",
};

export function turnLabel(turn: SessionTurnState): string {
  return TURN_LABELS[turn];
}
