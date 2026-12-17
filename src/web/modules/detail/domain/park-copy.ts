import type { ActionRefusal } from "../../../../shared/memory-refusal.js";
import {
  PARK_REFUSALS,
  type ParkRefusal,
} from "../../../../shared/session-park.js";

/** Keep the server's explanation when the client does not yet know a refusal code. */
export function parkFailureCopy(result: ActionRefusal): string {
  if (result.error === "park-refused") {
    if (result.text?.trim()) return result.text;
    if (result.reason && Object.hasOwn(PARK_REFUSALS, result.reason))
      return PARK_REFUSALS[result.reason as ParkRefusal];
  }
  if (result.status === 404) return "This card no longer exists.";
  if (result.status === null) return "Couldn't reach the server. Try again.";
  return "Could not park the session. Try again.";
}
