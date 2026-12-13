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
 * The model and effort a claude argv launches with, from its last `--model` and `--effort` flags.
 *
 * @remarks A flag left out means the account default, which Dispatch cannot read, so it stays out.
 */
export function launchModelOf(argv: string[]): {
  model?: string;
  effort?: string;
} {
  const found: { model?: string; effort?: string } = {};
  argv.forEach((arg, i) => {
    const [name, inline] = arg.split(/=(.*)/s, 2);
    const value = arg.includes("=") ? inline : argv[i + 1];
    if (!value || value.startsWith("-")) return;
    if (name === "--model") found.model = value;
    if (name === "--effort") found.effort = value;
  });
  return found;
}

/**
 * Launch arguments that leave the model to the account default: `--effort` only, and no configured
 * `--model` or `--effort`.
 */
export function accountDefaultModelArgs(input: {
  effort: string;
  claudeArgs: string[];
}): { leadingArgs: string[]; claudeArgs: string[] } {
  return {
    leadingArgs: ["--effort", input.effort],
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
