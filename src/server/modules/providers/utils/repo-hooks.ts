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

const RULE_MARK =
  "<!" + "-".repeat(2) + " dispatch-owned " + "-".repeat(2) + ">";
const headerPattern = /^(---\r?\n)([\s\S]*?)(^---[ \t]*)(\r?\n|$)/m;

function frontmatter(source: string) {
  const header = headerPattern.exec(source);
  return header?.index === 0 ? header : undefined;
}

/** A comment in the rule body does not give Dispatch permission to remove the file. */
export function ownedRule(source: string) {
  return (
    source.slice(frontmatter(source)?.[0].length ?? 0).split(/\r?\n/, 1)[0] ===
    RULE_MARK
  );
}

function prefix(glob: string, name: string) {
  const quoteChar = glob[0];
  if (quoteChar === '"')
    return '"' + JSON.stringify(name).slice(1, -1) + "/" + glob.slice(1);
  if (quoteChar === "'")
    return "'" + name.replaceAll("'", "''") + "/" + glob.slice(1);
  return name + "/" + glob;
}

/** Keep the header first so Claude can still read the path filters. */
export function repoRule(source: string, name: string) {
  const header = frontmatter(source);
  if (!header) return RULE_MARK + "\n" + source;
  const newline = header[4] || "\n";
  let paths = false;
  let flow = false;
  const lines = header[2].split(/(?<=\n)/).map((line) => {
    const key = /^paths[ \t]*:[ \t]*/.exec(line);
    const value = line.slice(key?.[0].length ?? 0);
    if (flow || (key && value.startsWith("["))) {
      flow = !/\][ \t]*(?:#.*)?\r?\n?$/.test(value);
      return (
        (key?.[0] ?? "") +
        value.replace(
          /(^|,)(\s*\[?\s*)("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^#,[\]\s][^,\]]*)/g,
          (_all, sep: string, space: string, glob: string) =>
            sep + space + prefix(glob, name),
        )
      );
    }
    if (key) {
      paths = true;
      if (/^[^#\s]/.test(value)) return key[0] + prefix(value, name);
    } else if (paths) {
      const item = /^[ \t]*-[ \t]+/.exec(line);
      if (item) return item[0] + prefix(line.slice(item[0].length), name);
      if (/^\s*[^\s#]/.test(line)) paths = false;
    }
    return line;
  });
  return (
    header[1] +
    lines.join("") +
    header[3] +
    newline +
    RULE_MARK +
    newline +
    source.slice(header[0].length)
  );
}
