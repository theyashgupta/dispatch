import { z } from "zod";

const END_OF_OPTIONS = "-".repeat(2);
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

/** A nested shell parses its command again, so quote paths for that shell first. */
function rewritePaths(command: string, repo: string): string {
  const dir = quote(repo);
  let context = "";
  let body = "";
  const variable = /\$(?:CLAUDE_PROJECT_DIR\b|\{CLAUDE_PROJECT_DIR\})/y;
  const quotedPath =
    /"\$(?:CLAUDE_PROJECT_DIR\b|\{CLAUDE_PROJECT_DIR\})(\/[^"\\$`]*)?"/y;
  for (let i = 0; i < command.length;) {
    const char = command[i];
    if (
      !context &&
      char === "'" &&
      /(?:^|[\s;/|&()])sh\s+-c\s+$/.test(command.slice(0, i))
    ) {
      const end = command.indexOf("'", i + 1);
      if (end !== -1) {
        body += quote(rewritePaths(command.slice(i + 1, end), repo));
        i = end + 1;
        continue;
      }
    }
    if (!context && char === '"') {
      quotedPath.lastIndex = i;
      const match = quotedPath.exec(command);
      if (match) {
        body += quote(repo + (match[1] ?? ""));
        i = quotedPath.lastIndex;
        continue;
      }
    }
    if (char === "$") {
      variable.lastIndex = i;
      if (variable.test(command)) {
        body += context + dir + context;
        i = variable.lastIndex;
        continue;
      }
    }
    if (char === "\\" && context !== "'") {
      body += command.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (char === "'" || char === '"') {
      if (!context) context = char;
      else if (context === char) context = "";
    }
    body += char;
    i++;
  }
  return body;
}

function rewrite(command: string, repo: string, wrapper?: string) {
  const dir = quote(repo);
  const body = rewritePaths(command, repo);
  const direct =
    "cd " + dir + " || exit 1; export CLAUDE_PROJECT_DIR=" + dir + "; " + body;
  return wrapper
    ? "node " +
        quote(wrapper) +
        " " +
        dir +
        " " +
        END_OF_OPTIONS +
        " " +
        quote(direct)
    : direct;
}

/** Validate the whole map before a repository contributes any commands. */
export function repoHooks(source: string, repo: string, wrapper?: string) {
  const { hooks = {} } = settings.parse(JSON.parse(source));
  for (const groups of Object.values(hooks)) {
    for (const entry of groups) {
      for (const hook of entry.hooks) {
        if (hook.command !== undefined)
          hook.command = rewrite(hook.command, repo, wrapper);
      }
    }
  }
  return hooks;
}
