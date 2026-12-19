import { z } from "zod";

/**
 * A worktree configuration must not run code in the Dispatch server.
 * @remarks These options do not block clean filter drivers or the effects of .gitattributes files in the worktree.
 */
export const REPO_HOOK_GIT = {
  args: [
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "diff.external=",
    "-c",
    "core.pager=cat",
    "-c",
    "core.sshCommand=false",
    "-c",
    "protocol.ext.allow=never",
    "-c",
    "core.attributesFile=/dev/null",
  ],
  diff: ["--no-ext-diff", "--no-textconv"],
  env: {
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  },
} as const;

const group = z.looseObject({
  hooks: z.array(
    z.looseObject({ type: z.string(), command: z.string().optional() }),
  ),
});
const settings = z.object({
  hooks: z.record(z.string(), z.array(group)).optional(),
});

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function wrapperPrefix(wrapper: string) {
  return "node " + quote(wrapper) + " ";
}

/** A corrupt mark needs independent evidence that the entire file belongs to Dispatch. */
export function onlyRepoHooks(source: string, wrapper: string) {
  try {
    const { hooks } = settings.strict().parse(JSON.parse(source));
    if (!hooks) return false;
    const prefix = wrapperPrefix(wrapper);
    const entries = Object.values(hooks).flatMap((groups) =>
      groups.flatMap((entry) => entry.hooks),
    );
    return (
      entries.length > 0 &&
      entries.every((hook) => hook.command?.startsWith(prefix))
    );
  } catch {
    return false;
  }
}

/** Validate all groups before counting this repository for path filtering. */
export function repoHooks(source: string) {
  return settings.parse(JSON.parse(source)).hooks ?? {};
}

/** Pass the original bytes as one shell argument so only the hook shell expands variables. */
export function wrapRepoHooks(
  hooks: ReturnType<typeof repoHooks>,
  repo: string,
  wrapper: string,
  scoped: boolean,
) {
  const prefix = wrapperPrefix(wrapper) + quote(repo) + " ";
  for (const groups of Object.values(hooks)) {
    for (const entry of groups) {
      for (const hook of entry.hooks) {
        if (hook.command === undefined) continue;
        const encoded = Buffer.from(hook.command).toString("base64url");
        hook.command = prefix + (encoded || "''") + (scoped ? " scoped" : "");
      }
    }
  }
}
