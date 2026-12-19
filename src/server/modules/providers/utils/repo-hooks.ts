import { z } from "zod";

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
  const prefix = "node " + quote(wrapper) + " " + quote(repo) + " ";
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
