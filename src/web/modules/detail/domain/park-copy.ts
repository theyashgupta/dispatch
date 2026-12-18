import type { ActionRefusal } from "../../../../shared/memory-refusal.js";
import {
  PARK_REFUSALS,
  parkRefusalText,
} from "../../../../shared/session-park.js";

/** Keep the server's explanation when the client does not yet know a refusal code. */
export function parkFailureCopy(
  result: ActionRefusal,
  action: "park" | "resume" = "park",
): string {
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
