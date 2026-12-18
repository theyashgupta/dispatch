export interface ActionRefusal {
  status: number | null;
  error?: string;
  reason?: string;
  text?: string;
}

/**
 * Build the sentence shown when the memory gate refuses an action.
 *
 * @remarks An empty or missing reason reads as "memory is low", so callers pass the server reason through untouched.
 */
export function memoryRefusalCopy(
  subject: "start" | "start the group" | "resume",
  reason: string | undefined,
): string {
  return `Not enough memory to ${subject}: ${reason || "memory is low"}. Try again after a loop finishes.`;
}

const START_CODE_COPY: Record<string, string> = {
  "card-paused": "Can't start: this loop is paused. Resume the loop first.",
};

const GENERIC_START_COPY = "Can't start this card. Try again.";

/**
 * Pick the text a toast or the start dialog shows for a start the server refused.
 *
 * @remarks The server answers some refusals with a kebab-case code and others with a lowercase
 * phrase. A code with no sentence here reads as the generic sentence, so a raw code never reaches the user.
 */
export function startRefusalText(result: {
  error: string;
  variant?: string;
}): string {
  if (result.variant === "memory") {
    return memoryRefusalCopy("start", result.error);
  }
  const mapped = START_CODE_COPY[result.error];
  if (mapped !== undefined) return mapped;
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(result.error)) return GENERIC_START_COPY;
  const text = result.error.charAt(0).toUpperCase() + result.error.slice(1);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
