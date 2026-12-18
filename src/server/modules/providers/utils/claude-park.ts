import {
  BACKGROUND_EXIT_MENU,
  inputBoxText,
  paneBusy,
  paneDialog,
  permissionDialog,
} from "../../../services/domain/supervisor-state.js";

/**
 * Match any known REPL-ready footer, which the trust dialog never renders.
 *
 * @remarks Claude Code changes the footer text between releases and with the permission mode, so the regex lists every known footer signature. Each signature is footer chrome, so a match means the session is past the trust prompt.
 */
export const READY =
  /\? for shortcuts|bypass permissions on|shift\+tab to cycle|manual mode on/;

const FOOTER_LINES = 5;
/**
 * Return the last non-blank lines of a pane, where Claude draws its input footer.
 *
 * @remarks Text higher up can be stale scrollback, so readiness is read from the footer only.
 */
export function footer(pane: string, lines = FOOTER_LINES): string {
  return pane
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(-lines)
    .join("\n");
}

/** Distinguish work that prevents exit from the menu that an exit attempt opens. */
export function readParkActivity(pane: string) {
  return {
    ready: READY.test(footer(pane)),
    draft: Boolean(inputBoxText(pane)),
    permission: Boolean(permissionDialog(pane)),
    dialog: Boolean(paneDialog(pane)),
    busy: paneBusy(pane) || /esc to interrupt/.test(footer(pane)),
    tool: /^\s*⎿\s+Running…/m.test(pane),
    background: /^[✻✽✶✳✢·]\s+Waiting for \d+ background/m.test(pane),
    exitMenu: BACKGROUND_EXIT_MENU.test(pane),
  };
}
