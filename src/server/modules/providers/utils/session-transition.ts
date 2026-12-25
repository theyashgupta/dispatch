interface Selection {
  provider: string;
  cwd: string;
  model: string | null;
}

export function sessionTransition(
  current: (Selection & { live: boolean }) | null,
  target: Selection & { available: boolean },
) {
  if (!target.available) return "reject";
  if (!current || current.provider !== target.provider)
    return "create_with_handoff";
  if (!current.live || current.cwd !== target.cwd) return "restart_and_resume";
  if (current.model !== target.model) return "switch_model_in_session";
  return "reuse";
}
