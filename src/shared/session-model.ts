import { ORCHESTRATOR_MODELS } from "./orchestrator-models.js";

export const CLAUDE_AGENT_LABEL = "Claude";

export const SESSION_EFFORTS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type SessionEffort = (typeof SESSION_EFFORTS)[number];

export interface SessionModelOption {
  value: string;
  label: string;
  efforts: string[];
}

export interface SessionModelState {
  model: string | null;
  effort: string | null;
  options: SessionModelOption[];
  source: "cli" | "settings";
  busy: boolean;
  note?: string;
}

export interface SessionModelChoice {
  model?: string;
  effort?: SessionEffort;
}

export type SessionModelResult = "applied" | "sent" | "saved" | "unconfirmed";

export const MODEL_VALUE = /^[\w.[\]-]{1,64}$/;

/**
 * The model list Settings offers, used when no stream child has reported its own list.
 *
 * @remarks Claude Code 2.1.340 reports the same five effort levels for every model it lists.
 */
export function settingsModelOptions(): SessionModelOption[] {
  return ORCHESTRATOR_MODELS.map((m) => ({
    value: m.id,
    label: m.label,
    efforts: [...SESSION_EFFORTS],
  }));
}

/** True when a value is one of the effort levels the CLI accepts. */
export function isSessionEffort(value: string): value is SessionEffort {
  return (SESSION_EFFORTS as readonly string[]).includes(value);
}
