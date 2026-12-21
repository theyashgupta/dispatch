import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = "scripts/comment-baseline.json";
const TOP_DIRS = ["src", "scripts", "tests"];
const SKIP_DIRS = new Set(["node_modules", "dist", "__screenshots__"]);
const FILE_RE = /\.(ts|tsx|mjs|js|css)$/;
const USAGE =
  "usage: node scripts/check-comment-ratchet.mjs [--root <dir>] [--update]";

function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (FILE_RE.test(entry.name))
        out.push(relative(root, path).split(sep).join("/"));
    }
  };
  for (const top of TOP_DIRS) walk(join(root, top));
  return out.sort();
}

function leaves(node, out) {
  const kids = node
    .getChildren()
    .filter(
      (k) =>
        !(
          k.kind >= ts.SyntaxKind.FirstJSDocNode &&
          k.kind <= ts.SyntaxKind.LastJSDocNode
        ),
    );
  if (kids.length === 0) out.push(node);
  else for (const kid of kids) leaves(kid, out);
}

function scriptKind(path) {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  return path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
}

function parse(path, text) {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(path),
  );
  const tokens = [];
  leaves(source, tokens);
  return { source, tokens };
}

export function commentRanges(path, text) {
  if (path.endsWith(".css"))
    return [...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => ({
      pos: m.index,
      end: m.index + m[0].length,
    }));
  const { tokens } = parse(path, text);
  const seen = new Map();
  for (const token of tokens) {
    const found = [
      ...(ts.getLeadingCommentRanges(text, token.getFullStart()) ?? []),
      ...(ts.getTrailingCommentRanges(text, token.end) ?? []),
    ];
    for (const range of found) seen.set(range.pos, range);
  }
  return [...seen.values()];
}

export function codeLineCount(path, text) {
  if (path.endsWith(".css")) {
    const bare = text.replace(/\/\*[\s\S]*?\*\//g, (m) =>
      m.replace(/[^\n]/g, " "),
    );
    return bare.split("\n").filter((line) => line.trim() !== "").length;
  }
  const { source, tokens } = parse(path, text);
  const lines = new Set();
  for (const token of tokens) {
    if (token.kind === ts.SyntaxKind.EndOfFileToken) continue;
    if (
      token.kind === ts.SyntaxKind.JsxText &&
      token.getText(source).trim() === ""
    )
      continue;
    const first = source.getLineAndCharacterOfPosition(token.getStart(source));
    const last = source.getLineAndCharacterOfPosition(token.end);
    for (let line = first.line; line <= last.line; line += 1) lines.add(line);
  }
  return lines.size;
}

export function countComments(files) {
  let comments = 0;
  let commentLines = 0;
  let codeLines = 0;
  for (const [path, text] of files) {
    codeLines += codeLineCount(path, text);
    for (const range of commentRanges(path, text)) {
      comments += 1;
      commentLines += text.slice(range.pos, range.end).split("\n").length;
    }
  }
  return {
    comments,
    commentLines,
    codeLines,
    density: density(commentLines, codeLines),
  };
}

export function density(commentLines, codeLines) {
  if (codeLines === 0) return 0;
  return Math.round((commentLines / codeLines) * 10000) / 100;
}

export function compare(count, baseline) {
  return {
    up: count.density > baseline.density,
    lower: count.density < baseline.density,
  };
}

function main(args) {
  const rootIndex = args.indexOf("--root");
  const root = rootIndex >= 0 ? args[rootIndex + 1] : defaultRoot;
  if (rootIndex >= 0 && !root) {
    console.log(USAGE);
    return 1;
  }
  const files = listFiles(root).map((p) => [
    p,
    readFileSync(join(root, p), "utf8"),
  ]);
  const count = countComments(files);
  if (args.includes("--update")) {
    const stored = existsSync(join(root, BASELINE_PATH))
      ? JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"))
      : null;
    if (stored && compare(count, stored).up) {
      console.log(
        `REFUSED: the density ${count.density} is above the baseline ${stored.density}. Lower the density first.`,
      );
      return 1;
    }
    writeFileSync(
      join(root, BASELINE_PATH),
      `${JSON.stringify(count, null, 2)}\n`,
    );
    console.log(`UPDATED: ${BASELINE_PATH} ${JSON.stringify(count)}`);
    return 0;
  }
  const baseline = JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"));
  const { up, lower } = compare(count, baseline);
  const summary = `${count.commentLines} comment lines, ${count.codeLines} code lines, ${count.density} per 100 (baseline ${baseline.density})`;
  if (up) {
    console.log(
      `FAIL: comment-ratchet, the comment density went up: ${summary}. Delete a comment that restates the code, or move a long reason to docs/adr. See .claude/skills/delete-comment/SKILL.md.`,
    );
    return 1;
  }
  console.log(
    `PASS: comment-ratchet, ${summary}${
      lower
        ? `. The density is lower. Run: node scripts/check-comment-ratchet.mjs --update`
        : ""
    }`,
  );
  return 0;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main(process.argv.slice(2)));
}
