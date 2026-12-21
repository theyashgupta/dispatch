export const ORCHESTRATOR_MODELS = [
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-fable-5-2", label: "Fable 5.2" },
  { id: "claude-fable-5-1", label: "Fable 5.1" },
] as const;

export const LOOP_EFFORTS = ["high", "max"] as const;

export const LOOP_MODEL_VALUES: readonly string[] = ORCHESTRATOR_MODELS.flatMap(
  (m) => LOOP_EFFORTS.map((effort) => `${m.id}:${effort}`),
);

const LEGACY_ALIASES: Readonly<Record<string, string>> = {
  opus: ORCHESTRATOR_MODELS[0].id,
};

export function normalizeOrchestratorModel(value: string): string {
  return Object.hasOwn(LEGACY_ALIASES, value) ? LEGACY_ALIASES[value] : value;
}

export function isOrchestratorModel(value: string): boolean {
  const id = normalizeOrchestratorModel(value);
  return ORCHESTRATOR_MODELS.some((m) => m.id === id);
}

export function isLoopModel(value: string | null): boolean {
  return value === null || LOOP_MODEL_VALUES.includes(value);
}
