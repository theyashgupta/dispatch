import { hasLiveSession } from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";

/**
 * The alert copy for a live session whose supervisor resume failed.
 *
 * @remarks A lost session shows its refusal in the lost-session panel instead. Only a status reason with the supervisor `resume: ` lead is shown, because a card already in Needs input keeps its older reason.
 */
export function liveResumeFailure(card: Card): string | null {
  if (!hasLiveSession(card)) return null;
  if (card.state !== "needs_input" || card.stateReason !== "resume_failed")
    return null;
  const copy = /^resume: (.+)/.exec(card.statusReason ?? "")?.[1]?.trim();
  return copy ? copy : null;
}

export interface SessionNoticeView {
  text: string;
  action: "move" | "open" | null;
}

/**
 * The card projects only its selected session.
 *
 * @remarks A sibling's move must never supply an action.
 */
export function sessionNotice(
  card: Card,
  targetName: string,
  terminalVisible: boolean,
): SessionNoticeView | null {
  const failure = liveResumeFailure(card);
  const move = card.terminalMove;
  if (!move || !card.activeSessionId || !card.tmuxSession || card.sessionLost)
    return failure ? { text: failure, action: null } : null;
  const explanation =
    failure ??
    (card.stateReason === "resume_failed"
      ? card.statusReason?.trim()
      : undefined);
  switch (move.phase) {
    case "available":
      return {
        text: explanation || `Did not move to ${targetName}.`,
        action: "move",
      };
    case "waiting":
      return {
        text: `Answer in the Terminal tab to finish the move to ${targetName}.`,
        action: terminalVisible ? null : "open",
      };
    case "recovering":
      return {
        text:
          explanation ||
          `Recovering the session after the move to ${targetName} failed.`,
        action: null,
      };
  }
}
