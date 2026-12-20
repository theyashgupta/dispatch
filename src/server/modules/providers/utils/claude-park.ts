import {
  backgroundExitMenu,
  inputBoxText,
  paneBusy,
  paneDialog,
  permissionDialog,
} from "./claude-supervisor-state.js";

export const READY =
  /\? for shortcuts|bypass permissions on|shift\+tab to cycle|manual mode on/;

const FOOTER_LINES = 5;
/**
 * Return the last non-blank lines of a pane.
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

/** Match any known REPL-ready footer, which the trust dialog never renders. */
export function readParkActivity(pane: string) {
  return {
    ready: READY.test(footer(pane)),
    draft: Boolean(inputBoxText(pane)),
    permission: Boolean(permissionDialog(pane)),
    dialog: Boolean(paneDialog(pane)),
    busy: paneBusy(pane) || /esc to interrupt/.test(footer(pane)),
    tool: /^\s*⎿\s+Running…/m.test(pane),
    background: /^[✻✽✶✳✢·]\s+Waiting for \d+ background/m.test(pane),
    exitMenu: backgroundExitMenu(pane),
  };
}
