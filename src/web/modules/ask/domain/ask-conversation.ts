import { ASK_LIMITS, type AskTurn } from "../../../../shared/types.js";

export type AskErrorKind = "busy" | "timeout" | "failed" | "invalid";

export interface AskState {
  turns: AskTurn[];
  pending: string | null;
  error: AskErrorKind | null;
  generation: number;
}

export type AskEvent =
  | { type: "send"; question: string }
  | { type: "answer"; answer: string }
  | { type: "fail"; error: AskErrorKind }
  | { type: "cancel" }
  | { type: "retry" }
  | { type: "clear" }
  | { type: "local"; turn: AskTurn; generation?: number };

export const EMPTY_ASK_STATE: AskState = {
  turns: [],
  pending: null,
  error: null,
  generation: 0,
};

/** Apply one conversation event. See docs/adr/ask-turns.md. */
export function askReducer(state: AskState, event: AskEvent): AskState {
  switch (event.type) {
    case "send":
      if (state.pending !== null) return state;
      return {
        ...state,
        turns: [...state.turns, { role: "user", text: event.question }],
        pending: event.question,
        error: null,
      };
    case "answer":
      return {
        ...state,
        turns: [...state.turns, { role: "assistant", text: event.answer }],
        pending: null,
        error: null,
      };
    case "fail":
      return { ...state, pending: null, error: event.error };
    case "cancel":
      return state.pending === null ? state : { ...state, pending: null };
    case "retry":
      if (state.error === null) return state;
      return { ...state, turns: state.turns.slice(0, -1), error: null };
    case "clear":
      return { ...EMPTY_ASK_STATE, generation: state.generation + 1 };
    case "local":
      if (state.pending !== null) return state;
      if (
        event.generation !== undefined &&
        event.generation !== state.generation
      ) {
        return state;
      }
      return { ...state, turns: [...state.turns, event.turn], error: null };
  }
}

/** Return the history a send carries. See docs/adr/ask-turns.md. */
export function askHistory(turns: readonly AskTurn[]): AskTurn[] {
  return turns
    .slice(-ASK_LIMITS.turns)
    .map((turn) =>
      turn.text.length > ASK_LIMITS.turnText
        ? { ...turn, text: turn.text.slice(0, ASK_LIMITS.turnText) }
        : turn,
    );
}
