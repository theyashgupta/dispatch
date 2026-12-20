import type { UpdateStatus } from "../../../../shared/types.js";

export function idleReason(
  mode: UpdateStatus["installMode"],
  hasService: boolean,
) {
  if (mode !== "global")
    return "Install when idle needs a global installation.";
  return hasService ? null : "Install when idle needs the Dispatch service.";
}
