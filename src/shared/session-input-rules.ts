import type { SupervisorState } from "./types.js";

export const KEYLESS_STATES: ReadonlySet<SupervisorState> = new Set([
  "permission_prompt",
  "usage_limit_dialog",
  "usage_limit_wait",
  "shell_prompt",
  "paused",
  "released",
]);

export const MODE_CHARACTERS: ReadonlySet<string> = new Set([
  "!",
  "/",
  "#",
  "&",
  "@",
]);
