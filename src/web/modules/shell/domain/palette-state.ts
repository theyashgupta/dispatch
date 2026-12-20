import { CHATS_GROUP } from "./commands.js";

export interface PaletteState {
  query: string;
  highlight: number;
  promptId: string | null;
  group: string | null;
}

export type PaletteAction =
  | { type: "query"; query: string }
  | { type: "move"; delta: number; count: number }
  | { type: "enter-prompt"; commandId: string }
  | { type: "open-group"; group: string }
  | { type: "leave-prompt" };

export const INITIAL_PALETTE: PaletteState = {
  query: "",
  highlight: 0,
  promptId: null,
  group: null,
};

const clamp = (index: number, count: number) =>
  Math.max(0, Math.min(index, count - 1));

/**
 * Palette input and highlight state over one index space: filtered commands, then card results.
 *
 * @remarks A new query resets the highlight to the first row and a move clamps it to the row
 * count it is given; the component clamps again at render when the rows change underneath.
 * Entering or leaving a prompt clears the query, so the typed text never carries across modes.
 * Opening in a group limits the commands to that group; leaving a prompt returns to the group it was opened in.
 */
export function paletteReducer(
  state: PaletteState,
  action: PaletteAction,
): PaletteState {
  switch (action.type) {
    case "query":
      return { ...state, query: action.query, highlight: 0 };
    case "move":
      return {
        ...state,
        highlight: clamp(state.highlight + action.delta, action.count),
      };
    case "enter-prompt":
      return { ...state, query: "", highlight: 0, promptId: action.commandId };
    case "open-group":
      return { ...INITIAL_PALETTE, group: action.group };
    case "leave-prompt":
      return { ...INITIAL_PALETTE, group: state.group };
  }
}

const CHATS_COPY = {
  label: "Search chats",
  placeholder: "Search chats",
  empty: "No chat has that title",
};

const DEFAULT_COPY = {
  label: "Search commands and tickets",
  placeholder: "Type a command or a ticket",
  empty: "No matching commands or tickets",
};

/** The input label, the placeholder and the no-result text for the group the palette shows. */
export function paletteCopy(group: string | null): typeof DEFAULT_COPY {
  return group === CHATS_GROUP ? CHATS_COPY : DEFAULT_COPY;
}

/** The row at a highlight index: a command first, then a card result after the commands. */
export function rowAt<C, R>(
  commands: readonly C[],
  results: readonly R[],
  index: number,
): { kind: "command"; command: C } | { kind: "card"; result: R } | null {
  if (index < commands.length) {
    const command = commands[index];
    return command === undefined ? null : { kind: "command", command };
  }
  const result = results[index - commands.length];
  return result === undefined ? null : { kind: "card", result };
}
