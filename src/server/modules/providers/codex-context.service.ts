import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

const MAX_BYTES = 4000;
export type CardContext = Record<
  string,
  { kind: "application"; value: string }
>;

async function skillsOf(cwd: string, repo: string) {
  let folder = cwd;
  for (const part of [repo, ".claude", "skills"]) {
    folder = path.join(folder, part);
    if (!(await lstat(folder).catch(() => null))?.isDirectory()) return [];
  }
  const entries = await readdir(folder, { withFileTypes: true }).catch(
    () => [],
  );
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[-\p{L}\p{N}_.]+$/u.test(entry.name))
      continue;
    if (
      (
        await lstat(path.join(folder, entry.name, "SKILL.md")).catch(() => null)
      )?.isFile()
    )
      names.push(entry.name);
  }
  return names.sort();
}

/** Codex orders fragments by key and truncates each value at 4000 UTF-8 bytes. */
export async function cardContext(
  cwd: string,
  repos: readonly string[],
): Promise<CardContext> {
  const lines = ["You cannot commit or push."];
  for (const repo of repos) {
    if (
      !repo ||
      repo === "." ||
      repo === ".." ||
      path.basename(repo) !== repo ||
      /[\r\n]/u.test(repo)
    )
      continue;
    const skills = await skillsOf(cwd, repo);
    lines.push(
      `Before you change a file in ${repo}/, read ${repo}/CLAUDE.md and the ${repo}/.claude/rules/*.md files whose paths match.`,
      `Skills are in ${repo}/.claude/skills/<name>/SKILL.md. Available names are ${skills.join(", ") || "none"}.`,
    );
  }
  const chunks: string[] = [];
  let value = "",
    bytes = 0;
  for (const char of lines.join("\n")) {
    const size = Buffer.byteLength(char);
    if (bytes + size > MAX_BYTES) {
      chunks.push(value);
      value = "";
      bytes = 0;
    }
    value += char;
    bytes += size;
  }
  chunks.push(value);
  const width = Math.max(2, String(chunks.length).length);
  return Object.fromEntries(
    chunks.map(
      (value, i) =>
        [
          `dispatch-${String(i + 1).padStart(width, "0")}`,
          { kind: "application", value },
        ] as const,
    ),
  );
}
