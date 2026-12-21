export interface PanelHistoryState {
  pushed: boolean;
  pendingBack: number;
}

export const INITIAL_PANEL_HISTORY: PanelHistoryState = {
  pushed: false,
  pendingBack: 0,
};

export function panelHistoryPushed(
  state: PanelHistoryState,
): PanelHistoryState {
  return { ...state, pushed: true };
}

/** Leave the takeover entry. See docs/adr/panel-history.md. */
export function panelHistoryLeft(
  state: PanelHistoryState,
  navigatedAway = false,
): {
  state: PanelHistoryState;
  back: boolean;
} {
  if (!state.pushed) return { state, back: false };
  if (navigatedAway) return { state: { ...state, pushed: false }, back: false };
  return {
    state: { pushed: false, pendingBack: state.pendingBack + 1 },
    back: true,
  };
}

/** Handle a popstate. See docs/adr/panel-history.md. */
export function panelHistoryPopped(state: PanelHistoryState): {
  state: PanelHistoryState;
  close: boolean;
} {
  if (state.pendingBack > 0) {
    return {
      state: { ...state, pendingBack: state.pendingBack - 1 },
      close: false,
    };
  }
  if (!state.pushed) return { state, close: false };
  return { state: { ...state, pushed: false }, close: true };
}
