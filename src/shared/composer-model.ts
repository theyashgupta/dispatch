import { REQUEST_OPEN_REASON } from "./composer-state.js";
import {
  isSessionEffort,
  SESSION_EFFORTS,
  type SessionEffort,
  type SessionModelResult,
  type SessionModelState,
} from "./session-model.js";

export const NEXT_TURN_NOTE = "Applies to the next turn";
export const TURN_RUNNING_REASON =
  "Claude is working. Change the model after this turn.";
export const DEFAULT_MODEL_LABEL = "Default model";

const EFFORT_LABELS: Record<SessionEffort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/**
 * The effort levels the menu offers for the session's model.
 *
 * @remarks A model missing from the options, or no model, offers every level the CLI accepts; levels
 * the CLI does not accept are dropped because the route refuses them.
 */
export function modelEfforts(
  state: Pick<SessionModelState, "model" | "options">,
): { value: SessionEffort; label: string }[] {
  const option = state.options.find((o) => o.value === state.model);
  const values = option?.efforts.filter(isSessionEffort) ?? [
    ...SESSION_EFFORTS,
  ];
  return values.map((value) => ({ value, label: EFFORT_LABELS[value] }));
}

/**
 * Why the model control is disabled, or null when a choice can be sent.
 *
 * @remarks The composer reason comes first, because a session that takes no message takes no model
 * change either.
 */
export function modelDisabledReason(input: {
  composer: { enabled: true } | { enabled: false; reason: string };
  turnRunning: boolean;
  busy: boolean;
}): string | null {
  if (!input.composer.enabled) return input.composer.reason;
  return input.turnRunning || input.busy ? TURN_RUNNING_REASON : null;
}

/**
 * The model lock reason to show as a note under the chat input, or null for no note.
 *
 * @remarks The input is usable under an open request only while a question is open, and then the
 * request reason contradicts the input placeholder. The control keeps the reason in its title.
 */
export function modelLockNote(reason: string | null): string | null {
  return reason === REQUEST_OPEN_REASON ? null : reason;
}

/** The note shown after the server took a model or effort choice. */
export function modelResultCopy(result: SessionModelResult): string {
  switch (result) {
    case "applied":
      return "Changed. Applies to the next turn.";
    case "sent":
      return "Sent to Claude. Applies to the next turn.";
    case "saved":
      return "Saved. Applies when the terminal session restarts.";
    case "unconfirmed":
      return "Sent, but Claude has not confirmed it. Check the Terminal tab.";
  }
}

/** The note shown when the server refuses a model or effort choice. */
export function modelFailureCopy(failure: {
  status: number;
  error: string | null;
}): string {
  switch (failure.error) {
    case "turn-running":
      return TURN_RUNNING_REASON;
    case "session-state-refused":
      return "Claude can't change the model in its current state.";
    case "no-live-session":
      return "This session has no live process.";
    case "invalid-model":
      return "This model or effort is not available.";
    default:
      return failure.status === 0
        ? "Couldn't reach Dispatch. Try again."
        : "Couldn't change the model. Try again.";
  }
}
