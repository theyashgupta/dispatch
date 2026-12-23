import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../../shared/account-chain.js";
import type { ActionRefusal } from "../../../../shared/memory-refusal.js";
import {
  PARK_REFUSALS,
  parkRefusalText,
} from "../../../../shared/session-park.js";

export function parkFailureCopy(
  result: ActionRefusal,
  action: "park" | "resume" = "park",
): string {
  if (result.error === RENEWAL_STUCK_CODE) return RENEWAL_STUCK_MESSAGE;
  if (result.error === "park-refused" || result.error === "resume-refused") {
    const text = parkRefusalText(result.reason, result.text);
    if (text) return text;
  }
  if (result.status === 404) return "This card no longer exists.";
  if (result.status === null) return "Couldn't reach the server. Try again.";
  if (action === "resume" || result.error === "resume-refused")
    return PARK_REFUSALS["resume-failed"];
  return "Could not park the session. Try again.";
}
