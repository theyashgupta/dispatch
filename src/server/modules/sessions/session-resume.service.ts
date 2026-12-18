import { isParked } from "../../../shared/session-park.js";
import type { Card } from "../../../shared/types.js";
import { pendingResume } from "../../services/orchestration/card-lock.js";
import { resumeParkedSession } from "../../services/orchestration/resume-session.js";

export { isResuming } from "../../services/orchestration/card-lock.js";
export {
  resumeParkedSession,
  resumeTools,
} from "../../services/orchestration/resume-session.js";

/** Join before waiting for account moves, whose lock can time out before readiness. */
export function resumeBeforeInput(card: Card): Promise<void> | undefined {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  return (
    pendingResume(card.id) ??
    (session && isParked(session)
      ? resumeParkedSession(card.id, "message")
      : undefined)
  );
}
