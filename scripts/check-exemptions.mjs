import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { GATE_EXEMPTIONS, exemptFiles } from "./gate-exemptions.mjs";

const DISABLE = /\b(?:eslint|oxlint)-disable(?:-next-line|-line)?\b(.*)$/;
const GUARDED_RULE = /(?:^|[\s,])(?:syntax|local|boundaries)\//;

/**
 * List the problems of the central exemption list: a file that does not exist, an empty reason or a duplicate entry.
 */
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
 * List the lines of a file that disable a syntax, local or boundaries rule inline, or disable all rules.
 *
 * @remarks
 * A bare disable comment turns off the guarded rules too, so it fails the same way.
 */
export function findInlineDisables(rel, text) {
  return text.split("\n").flatMap((line, index) => {
    const match = DISABLE.exec(line);
    if (!match) return [];
    const rules = match[1]
      .replace(/\*\/.*$/, "")
      .split("--")[0]
      .trim();
    return !rules || GUARDED_RULE.test(rules) ? [`${rel}:${index + 1}`] : [];
  });
}

/**
 * Check the exemption list and the source tree, and return the exit code.
 */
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
