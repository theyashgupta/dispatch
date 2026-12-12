import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const EXTENSIONS = /\.(mjs|js|cjs|ts|tsx|mts|sh|bash|md|json)$/;

const EXEMPT = new Set([
  "src/server/shared/tmux/tmux.ts",
  "scripts/check-tmux-socket.mjs",
  "scripts/check-tmux-socket.test.mjs",
]);

const VERBS = new Set(["kill-server", "kill-session"]);

const COMMAND_RE =
  /(?<![\w.-])["']?(?:[\w.~-]*\/)*tmux["']?(?=\s)((?:(?!(?<![\w./-])tmux\s)[^\n])*?)\bkill-(server|session)\b/g;

/**
 * Report every tmux command in a line of text whose kill verb has no -L or -S before it.
 *
 * @remarks Each `;`, `&&`, `||` or `|` part is scanned alone so an option of one command never
 * covers the next, and the `(?=\s)` lookahead keeps a socket path such as `/tmp/tmux-501/x` from
 * counting as the command.
 */
function scanCommandText(text) {
  const reasons = [];
  const matches = text
    .split(/;|&&|\|\|?/)
    .flatMap((part) => [...part.matchAll(COMMAND_RE)]);
  for (const match of matches) {
    if (!/\s-[LS]\s/.test(`${match[1]} `)) {
      reasons.push(
        `kill-${match[2]} without -L or -S reaches the server named by $TMUX`,
      );
    }
  }
  return reasons;
}

const TEST_FILE = /\.test\.(ts|mjs)$|\/test-support\//;

const SERVER_BOOT = /bootstrap(?:\/|["'],\s*["'])(?:index|cli)\.(?:js|ts)/;

/**
 * Tell whether an argv list names its server with a literal -L/-S, or a TMUX_SERVER_ARGS spread in a test file.
 *
 * @remarks `TMUX_SERVER_ARGS` is empty in the home instance, so only a test process, where it is
 * always a private `-L` label, may rely on it.
 */
function namesServer(elements, file) {
  return elements.some(
    (el) =>
      (ts.isStringLiteralLike(el) && (el.text === "-L" || el.text === "-S")) ||
      (TEST_FILE.test(file) &&
        ts.isSpreadElement(el) &&
        el.expression.getText().endsWith("TMUX_SERVER_ARGS")),
  );
}

/**
 * Report a script under scripts/ that boots a Dispatch server or runs the CLI without isolating tmux.
 *
 * @remarks A server booted with a sandbox HOME has an empty `TMUX_SERVER_ARGS`, so its bare tmux
 * calls reach the default server unless the script sets `TMUX_TMPDIR`, usually through `isolateTmux()`.
 */
function scanServerBoot(file, text) {
  if (!/^scripts\/.*\.(mjs|js|ts)$/.test(file) || TEST_FILE.test(file))
    return [];
  const index = text.split("\n").findIndex((l) => SERVER_BOOT.test(l));
  if (index === -1 || /isolateTmux\(|TMUX_TMPDIR/.test(text)) return [];
  return [
    {
      line: index + 1,
      reason:
        "boots a Dispatch server or runs the dispatch CLI without isolateTmux() or TMUX_TMPDIR",
    },
  ];
}

/**
 * Scan one file's text for tmux kills that do not name their server and for unisolated server boots.
 *
 * @remarks JS and TS files are walked as an AST so comments never match; shell, Markdown and JSON
 * files are checked line by line.
 */
export function scanSource(file, text) {
  const violations = scanServerBoot(file, text);
  if (!/kill-(server|session)/.test(text)) return violations;
  if (/\.(sh|bash|md|json)$/.test(file)) {
    text.split("\n").forEach((line, i) => {
      for (const reason of scanCommandText(line)) {
        violations.push({ line: i + 1, reason });
      }
    });
    return violations;
  }
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx")
      ? ts.ScriptKind.TSX
      : /\.(mjs|js|cjs)$/.test(file)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS,
  );
  const report = (node, reason) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(
      node.getStart(sourceFile),
    );
    violations.push({ line: line + 1, reason });
  };
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) && VERBS.has(node.text)) {
      const parent = node.parent;
      const siblings = ts.isArrayLiteralExpression(parent)
        ? parent.elements
        : ts.isCallExpression(parent) && parent.arguments.includes(node)
          ? parent.arguments
          : undefined;
      if (!siblings || !namesServer(siblings, file)) {
        report(
          node,
          `"${node.text}" must share its argv with "-L" or "-S" (or TMUX_SERVER_ARGS in a test file)`,
        );
      }
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateLiteral(node)) {
      for (const reason of scanCommandText(node.getText(sourceFile))) {
        report(node, reason);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

/**
 * Scan every tracked or new file and print one `file:line: reason` per violation.
 *
 * @remarks `src/server/shared/tmux/tmux.ts` is exempt because the production home instance uses the
 * default server on purpose, so its existing sessions survive an upgrade.
 */
function main() {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((f) => EXTENSIONS.test(f) && !EXEMPT.has(f));
  const lines = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path) || !statSync(path).isFile()) continue;
    for (const v of scanSource(file, readFileSync(path, "utf8"))) {
      lines.push(`${file}:${v.line}: ${v.reason}`);
    }
  }
  if (lines.length === 0) {
    console.log("OK: tmux-socket");
    return 0;
  }
  console.log(lines.join("\n"));
  console.log(`FAIL: tmux-socket (${lines.length} violations)`);
  return 1;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main());
}
