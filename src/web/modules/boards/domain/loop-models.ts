import {
  LOOP_EFFORTS,
  ORCHESTRATOR_MODELS,
} from "../../../../shared/orchestrator-models.js";

export interface SelectOption {
  value: string;
  label: string;
}

export const SESSION_SETTINGS = "session-settings";

export function loopModelOptions(): SelectOption[] {
  return [
    { value: SESSION_SETTINGS, label: "Session settings" },
    ...ORCHESTRATOR_MODELS.flatMap((m) =>
      LOOP_EFFORTS.map((effort) => ({
        value: `${m.id}:${effort}`,
        label: `${m.label}, ${effort} effort`,
      })),
    ),
  ];
}

export function loopModelValue(stored: string | null): string {
  return stored ?? SESSION_SETTINGS;
}

export function storedLoopModel(value: string): string | null {
  return value === SESSION_SETTINGS ? null : value;
}
