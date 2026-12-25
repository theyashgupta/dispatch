import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { GATE_EXEMPTIONS, exemptFiles } from "./gate-exemptions.mjs";

const DISABLE =
  /(?:\/\*\s*)?\b(?:eslint|oxlint)-disable(?:-next-line|-line)?\b/g;
const GUARDED_RULE =
  /^(?:(?:syntax|local|boundaries)\/|(?:[^\s,]+\/)?(?:exhaustive-deps|rules-of-hooks))/;

export function checkEntries(exemptions, exists) {
  const problems = [];
  for (const [gate, entries] of Object.entries(exemptions)) {
    const seen = new Set();
    for (const { file, reason } of entries) {
      if (!exists(file))
        problems.push(`${gate}: ${file} does not exist. Remove the entry.`);
      if (typeof reason !== "string" || !reason.trim())
        problems.push(`${gate}: ${file} has no reason. Add one.`);
      if (seen.has(file))
        problems.push(
          `${gate}: the list has ${file} two times. Remove one entry.`,
        );
      seen.add(file);
    }
  }
  return problems;
}

/**
 * List the lines of a file that disable a guarded rule inline, or disable all rules.
 *
 * @remarks A disabled hook check also stops the oxlint React compiler rules in the function, so it is guarded too.
 */
export function findInlineDisables(rel, text) {
  const problems = new Set();
  for (const match of text.matchAll(DISABLE)) {
    const start = match.index + match[0].length;
    const end = text.indexOf(match[0].startsWith("/*") ? "*/" : "\n", start);
    const rules = text
      .slice(start, end === -1 ? undefined : end)
      .split(/^\s*-(?:-|\s|$)|\s-{2,}(?:\s|$)/)[0]
      .split(/[\s,]+/)
      .map((rule) => rule.replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    if (!rules.length || rules.some((rule) => GUARDED_RULE.test(rule))) {
      const line = text.slice(0, match.index).split("\n").length;
      problems.add(`${rel}:${line}`);
    }
  }
  return [...problems];
}

function main() {
  const problems = checkEntries(GATE_EXEMPTIONS, existsSync);
  const exempt = exemptFiles("inline-disable");
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "src"],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter((rel) => /\.(?:[cm]?[jt]sx?)$/.test(rel) && !exempt.includes(rel));
  for (const rel of files) {
    for (const where of findInlineDisables(rel, readFileSync(rel, "utf8"))) {
      problems.push(
        `${where} disables a gate rule inline. Fix the code, or add the file with a reason to scripts/gate-exemptions.mjs (see the lint-gates skill).`,
      );
    }
  }
  for (const problem of problems) console.error(`check-exemptions: ${problem}`);
  return problems.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
