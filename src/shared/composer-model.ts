import { REQUEST_OPEN_REASON } from "./composer-state.js";
import {
  CLAUDE_AGENT_LABEL,
  isSessionEffort,
  SESSION_EFFORTS,
  type SessionEffort,
  type SessionModelResult,
  type SessionModelState,
} from "./session-model.js";

export const NEXT_TURN_NOTE = "Applies to the next turn";
function runningReason(agent: string = CLAUDE_AGENT_LABEL) {
  return `${agent} is working. Change the model after this turn.`;
}
export const TURN_RUNNING_REASON = runningReason();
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
 * @remarks A model missing from the options, or no model, offers every level the CLI accepts. Levels the CLI does not accept are dropped because the route refuses them.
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
 * Why the model control is disabled.
 *
 * @remarks The composer reason comes first, because a session that takes no message takes no model change either.
 */
export function modelDisabledReason(input: {
  agentLabel?: string;
  composer: { enabled: true } | { enabled: false; reason: string };
  turnRunning: boolean;
  busy: boolean;
}): string | null {
  if (!input.composer.enabled) return input.composer.reason;
  return input.turnRunning || input.busy
    ? runningReason(input.agentLabel)
    : null;
}

/**
 * The model lock reason to show as a note under the chat input.
 *
 * @remarks The input is usable under an open request only while a question is open, and then the request reason contradicts the input placeholder. The control keeps the reason in its title.
 */
export function modelLockNote(reason: string | null): string | null {
  return reason === REQUEST_OPEN_REASON ? null : reason;
}

export function effortChoices(values: readonly string[]) {
  return values.map((value) => ({
    value,
    label: isSessionEffort(value) ? EFFORT_LABELS[value] : value,
  }));
}

export function modelResultCopy(
  result: SessionModelResult,
  agent: string = CLAUDE_AGENT_LABEL,
): string {
  switch (result) {
    case "applied":
      return "Changed. Applies to the next turn.";
    case "sent":
      return `Sent to ${agent}. Applies to the next turn.`;
    case "saved":
      return "Saved. Applies when the terminal session restarts.";
    case "unconfirmed":
      return `Sent, but ${agent} has not confirmed it. Check the Terminal tab.`;
  }
}

export function modelFailureCopy(
  failure: {
    status: number;
    error: string | null;
    message?: string;
  },
  agent: string = CLAUDE_AGENT_LABEL,
): string {
  switch (failure.error) {
    case "turn-running":
      return runningReason(agent);
    case "session-state-refused":
      return `${agent} can't change the model in its current state.`;
    case "no-live-session":
      return "This session has no live process.";
    case "invalid-model":
      return "This model or effort is not available.";
    case "session-busy":
      if (failure.message?.trim()) return failure.message;
      break;
  }
  return failure.status === 0
    ? "Couldn't reach Dispatch. Try again."
    : "Couldn't change the model. Try again.";
}
