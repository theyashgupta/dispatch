import { BACKGROUND_EXIT_MENU } from "../../../services/domain/supervisor-state.js";

/** Distinguish work that prevents exit from the menu that an exit attempt opens. */
export function readParkActivity(pane: string) {
  return {
    tool: /^\s*⎿\s+Running…/m.test(pane),
    background: /^[✻✽✶✳✢·]\s+Waiting for \d+ background/m.test(pane),
    exitMenu: BACKGROUND_EXIT_MENU.test(pane),
  };
}
