import { capturePane } from "../../../shared/tmux/index.js";
import { permissionDialog } from "./claude-supervisor-state.js";

const CONTROL = /\p{Cc}+/gu;

/** A relaunch clears the screen before drawing the prompt. Only the readiness poll can wait through blank rows. */
export async function captureForInput(
  target: string,
  phase: "poll" | "key" = "key",
): Promise<
  { pane: string } | { reason: "permission dialog" | "capture failed" }
> {
  const pane = await capturePane(target).catch(() => null);
  if (!pane || (phase === "key" && !pane.trim()))
    return { reason: "capture failed" };
  return permissionDialog(pane) ? { reason: "permission dialog" } : { pane };
}

/** The line `sendConfirmed` types for a text: control characters become a space, then trimmed. */
export function typedLine(text: string): string {
  return text.replace(CONTROL, " ").trim();
}
