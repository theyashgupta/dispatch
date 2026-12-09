const OWNED_FLAGS = new Set(["--model", "--effort"]);

/** Drop each named flag and its value, in both the `--flag value` and the `--flag=value` form. */
function withoutFlags(args: string[], names: ReadonlySet<string>): string[] {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const name = args[i].split("=", 1)[0];
    if (!names.has(name)) {
      kept.push(args[i]);
    } else if (!args[i].includes("=") && i + 1 < args.length) {
      if (!args[i + 1].startsWith("-")) i += 1;
    }
  }
  return kept;
}

/**
 * Build the Claude arguments of a group loop session from the board policy loop model.
 *
 * @remarks
 * A `null` loop model means the session settings, so the configured arguments stay as they are.
 * Otherwise `--model` and `--effort` leave the configured arguments, so the policy wins over Settings.
 */
export function groupLaunchArgs(input: {
  loopModel: string | null;
  claudeArgs: string[];
}): { leadingArgs: string[]; claudeArgs: string[] } {
  if (input.loopModel === null) {
    return { leadingArgs: [], claudeArgs: input.claudeArgs };
  }
  const [model, effort] = input.loopModel.split(":");
  return {
    leadingArgs: ["--model", model, "--effort", effort],
    claudeArgs: withoutFlags(input.claudeArgs, OWNED_FLAGS),
  };
}

/**
 * Apply a session's composer model choice to launch arguments.
 *
 * @remarks Only the flag the choice sets leaves both lists, so a model-only choice keeps the
 * configured or policy effort. The choice goes last in the leading arguments.
 */
export function modelChoiceArgs(
  args: { leadingArgs: string[]; claudeArgs: string[] },
  choice: { model?: string; effort?: string } | undefined,
): { leadingArgs: string[]; claudeArgs: string[] } {
  const chosen = [
    ...(choice?.model ? ["--model", choice.model] : []),
    ...(choice?.effort ? ["--effort", choice.effort] : []),
  ];
  if (chosen.length === 0) return args;
  const names = new Set(chosen.filter((a) => OWNED_FLAGS.has(a)));
  return {
    leadingArgs: [...withoutFlags(args.leadingArgs, names), ...chosen],
    claudeArgs: withoutFlags(args.claudeArgs, names),
  };
}
