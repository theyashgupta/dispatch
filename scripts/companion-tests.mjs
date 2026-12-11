import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { exemptFiles } from "./gate-exemptions.mjs";

const USAGE = "usage: node scripts/companion-tests.mjs check | hook | all";
const WEB_SUBJECT =
  /^src\/web\/(?:modules\/[^/]+\/domain\/[^/]+(?<!\.test|\.d)\.ts|(?:modules\/[^/]+\/)?queries\/[^/]+-queries(?<!\.test)\.ts)$/;
const SERVER_SUBJECT =
  /^src\/server\/(?:(?:routes|services)\/.+|modules\/[^/]+\/(?:(?:controllers\/)?[^/]+\.controller|(?:services\/)?[^/]+\.service|utils\/(?!index\.ts$)[^/]+))(?<!\.test|\.d)\.ts$/;
const GATED_COMMAND = /\bgit\s+commit\b|\bgh\s+pr\s+create\b/;

/**
 * Return the path of the test file that must sit beside a subject file.
 */
export function companionOf(rel) {
  return rel.replace(/\.ts$/, ".test.ts");
}

/**
 * List the subject files that have no companion test, and the exemptions that match no missing test.
 *
 * @remarks
 * Every web subject is judged, but only the server subjects in `added`, because the legacy server tree has tests with other names.
 */
export function findMissing({ files, added, exempt }) {
  const present = new Set(files);
  const subjects = [
    ...files.filter((rel) => WEB_SUBJECT.test(rel)),
    ...added.filter((rel) => SERVER_SUBJECT.test(rel) && present.has(rel)),
  ];
  const lacking = subjects.filter((rel) => !present.has(companionOf(rel)));
  const lackingSet = new Set(lacking);
  return {
    missing: lacking.filter((rel) => !exempt.includes(rel)),
    stale: exempt.filter((rel) => !lackingSet.has(rel)),
  };
}

/**
 * Run git in a folder and return the non-empty output lines.
 */
function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\n")
    .filter(Boolean);
}

/**
 * List the files that the branch adds since its merge base with origin/main, or null when there is no merge base.
 *
 * @remarks
 * A shallow clone has no merge base. Then the server half is skipped and the web half still runs.
 */
function branchAdded(cwd) {
  let base;
  try {
    [base] = git(cwd, ["merge-base", "HEAD", "origin/main"]);
  } catch {
    return null;
  }
  return [
    ...git(cwd, [
      "diff",
      "--name-only",
      "--diff-filter=A",
      base,
      "--",
      "src/server",
    ]),
    ...git(cwd, ["ls-files", "--others", "--exclude-standard", "src/server"]),
  ];
}

/**
 * Collect the gate input for one mode.
 */
function collect(cwd, mode) {
  const files = git(cwd, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "src",
  ]);
  const added = mode === "all" ? files : branchAdded(cwd);
  if (added === null) {
    console.error(
      "companion-tests: no merge base with origin/main, so the server files are not checked.",
    );
  }
  return { files, added: added ?? [], exempt: exemptFiles("companion-tests") };
}

/**
 * Format the missing list as one line per file.
 */
function report({ missing, stale }) {
  return [
    ...missing.map(
      (rel) =>
        `companion-tests: ${rel} has no test. Add ${companionOf(rel)} beside it (see the write-tests skill).`,
    ),
    ...stale.map(
      (rel) =>
        `companion-tests: the exemption for ${rel} matches no missing test. Remove it from scripts/gate-exemptions.mjs.`,
    ),
  ].join("\n");
}

/**
 * Decide a PreToolUse Bash call and return the exit code.
 *
 * @remarks
 * Only a commit or a PR create is gated. Bad input exits 0, because a hook fails open.
 */
function hook() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return 0;
  }
  const command = payload?.tool_input?.command;
  if (typeof command !== "string" || !GATED_COMMAND.test(command)) return 0;
  try {
    const result = findMissing(collect(payload.cwd ?? process.cwd(), "check"));
    if (result.missing.length === 0) return 0;
    console.error(report({ missing: result.missing, stale: [] }));
    return 2;
  } catch {
    return 0;
  }
}

/**
 * Run one mode and return the exit code.
 */
function main(mode) {
  if (mode === "hook") return hook();
  if (mode !== "check" && mode !== "all") {
    console.error(USAGE);
    return 2;
  }
  const result = findMissing(collect(process.cwd(), mode));
  const text = report(result);
  if (text) console.error(text);
  return text ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv[2]);
}
