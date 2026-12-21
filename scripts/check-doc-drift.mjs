import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { scenarioDrift } from "./scenario-names.mjs";

const SRC_DIR = "src";
const SCRIPTS_DIR = "scripts";
const DOCS_PATH = join("docs", "ARCHITECTURE.md");
const SKIP_DIRS = new Set([join("src", "web", "dist")]);

const SOURCE_EXT_RE = /\.(ts|tsx|mjs|js)$/;

function walkAll(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (SKIP_DIRS.has(full) || entry === "node_modules") continue;
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkAll(full));
    else out.push(full.split("\\").join("/"));
  }
  return out;
}

function walkTsFiles(dir) {
  return walkAll(dir).filter((f) => /\.(ts|tsx)$/.test(f));
}

/**
 * List top-level repo-root config files.
 *
 * @remarks The doc cites a handful of these alongside its src/scripts references.
 */
function listRootConfigFiles() {
  return readdirSync(".")
    .filter((entry) => statSync(entry).isFile() && SOURCE_EXT_RE.test(entry))
    .map((entry) => entry);
}

/**
 * GitHub-flavored heading slug.
 *
 * @remarks Does not handle GitHub's duplicate-heading `-1`/`-2` suffixing. This doc has no
 * duplicate heading text.
 */
function slugify(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function collectDocAnchors(docText) {
  const anchors = new Set();
  for (const line of docText.split("\n")) {
    const m = /^#{2,3}\s+(.+)$/.exec(line);
    if (m) anchors.add(slugify(m[1]));
  }
  return anchors;
}

function checkDanglingSeeAnchors(anchors) {
  const violations = [];
  for (const file of walkTsFiles(SRC_DIR)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const re = /@see docs\/ARCHITECTURE\.md#([\w-]+)/g;
      let m;
      while ((m = re.exec(line))) {
        const anchor = m[1];
        if (!anchors.has(anchor)) {
          violations.push(
            `${file}:${i + 1}: dangling @see anchor "#${anchor}" (no matching heading in ${DOCS_PATH})`,
          );
        }
      }
    });
  }
  return violations;
}

/** Find every backtick-quoted source-file reference that does not resolve. See docs/adr/doc-drift-scope.md. */
function checkDanglingDocPaths(realFiles, docText) {
  const violations = [];
  const lines = docText.split("\n");
  const seenOnLine = new Map();
  lines.forEach((line, i) => {
    const re = /`([\w./-]+\.(?:ts|tsx|mjs|js))(?:#[\w.]+)?`/g;
    let m;
    while ((m = re.exec(line))) {
      const candidate = m[1];
      const key = `${i}:${candidate}`;
      if (seenOnLine.has(key)) continue;
      seenOnLine.set(key, true);
      const resolved = realFiles.some(
        (real) => real === candidate || real.endsWith(`/${candidate}`),
      );
      if (!resolved) {
        violations.push(
          `${DOCS_PATH}:${i + 1}: dangling source reference "${candidate}" (no file under src/ or scripts/ ends with this path)`,
        );
      }
    }
  });
  return violations;
}

const ALWAYS_PATTERNS = [
  { name: "this phase", re: /this phase/i },
  { name: "pre-this-phase", re: /pre-this-phase/i },
  { name: "phase-smoke-tester", re: /phase-smoke-tester/i },
  { name: "ROADMAP", re: /\broadmap\b/i },
  { name: ".planning/", re: /\.planning\// },
];

const JSDOC_EXEMPT_PATTERNS = [
  { name: "Plan NN-NN", re: /\bplan\s+\d{2}-\d{2}\b/i },
  { name: "Phase <number>", re: /\bphase\s+\d+\b/i },
];

const LOOP_FORMAT_FILES = [
  /^src\/server\/services\/domain\/loop-progress(\.test)?\.ts$/,
  /^src\/server\/modules\/providers\/utils\/claude-supervisor-state(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/supervisor-actions\.test\.ts$/,
  /^src\/server\/services\/orchestration\/loop-progress-reader(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/loop-progress-model\.test\.ts$/,
  /^src\/server\/test-support\/loop-fixtures\.ts$/,
  /^src\/server\/services\/orchestration\/g19-manual-run-fixture\.test\.ts$/,
  /^src\/shared\/(attention-queue|loop-view)\.test\.ts$/,
  /^src\/server\/services\/domain\/prd-progress(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/supervisor-handoff(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/supervisor-record\.test\.ts$/,
  /^src\/server\/routes\/loop-engine-close-route\.test\.ts$/,
  /^src\/server\/services\/domain\/loop-completion(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/hook-events\.test\.ts$/,
];
const LOOP_FORMAT_PATTERNS = new Set([
  "ROADMAP",
  ".planning/",
  "Phase <number>",
]);
const ROADMAP_TOOL_FILES = [
  /^src\/server\/test-support\/fake-claude-tui\.test\.ts$/,
  /^src\/shared\/session-states(\.test)?\.ts$/,
  /^src\/server\/modules\/playbooks\/playbooks\.service\.ts$/,
  /^src\/server\/bootstrap\/config\.ts$/,
  /^src\/server\/services\/domain\/cross-session-inbound(\.test)?\.ts$/,
  /^src\/server\/services\/orchestration\/(build-launch|start-session-reattach|steps)\.test\.ts$/,
  /^src\/web\/modules\/settings\/components\/CrossSessionInboundSection\.tsx$/,
  /^src\/server\/modules\/playbooks\/playbooks-seed\.service\.test\.ts$/,
  /^src\/web\/modules\/card-actions\/domain\/playbook-picker(\.test)?\.ts$/,
];

/**
 * Scan for planning-process vocabulary.
 *
 * @remarks Files in `LOOP_FORMAT_FILES` parse roadmap loop files, so `.planning/`, ROADMAP and phase lines are their input format and skip those patterns only. Files in `ROADMAP_TOOL_FILES` name roadmaps on purpose, for example the "Roadmap Loop" playbook name, so they skip ROADMAP only.
 */
function checkPlanningVocabulary() {
  const violations = [];
  for (const file of walkTsFiles(SRC_DIR)) {
    const lines = readFileSync(file, "utf8").split("\n");
    const loopFormat = LOOP_FORMAT_FILES.some((re) => re.test(file));
    const roadmapTool = ROADMAP_TOOL_FILES.some((re) => re.test(file));
    const applies = ({ name }) =>
      !(loopFormat && LOOP_FORMAT_PATTERNS.has(name)) &&
      !(roadmapTool && name === "ROADMAP");
    let inDoc = false;
    lines.forEach((line, i) => {
      if (line.includes("/**")) inDoc = true;
      for (const { name, re } of ALWAYS_PATTERNS.filter(applies)) {
        if (re.test(line)) {
          violations.push(
            `${file}:${i + 1}: planning vocabulary "${name}" — ${line.trim()}`,
          );
        }
      }
      if (!inDoc) {
        for (const { name, re } of JSDOC_EXEMPT_PATTERNS.filter(applies)) {
          if (re.test(line)) {
            violations.push(
              `${file}:${i + 1}: planning vocabulary "${name}" — ${line.trim()}`,
            );
          }
        }
      }
      if (line.includes("*/")) inDoc = false;
    });
  }
  return violations;
}

function run() {
  const docText = readFileSync(DOCS_PATH, "utf8");
  const anchors = collectDocAnchors(docText);
  const realFiles = [
    ...walkAll(SRC_DIR),
    ...walkAll(SCRIPTS_DIR),
    ...listRootConfigFiles(),
  ].filter((f) => SOURCE_EXT_RE.test(f));

  const danglingAnchors = checkDanglingSeeAnchors(anchors);
  const danglingDocPaths = checkDanglingDocPaths(realFiles, docText);
  const planningVocab = checkPlanningVocabulary();

  const sections = [
    ["Class 1a — dangling @see anchors", danglingAnchors],
    ["Class 1b — dangling doc source references", danglingDocPaths],
    ["Class 2 — planning vocabulary in src/", planningVocab],
    ["Class 3 - stale scenario names or list", scenarioDrift(process.cwd())],
  ];

  let total = 0;
  for (const [label, violations] of sections) {
    if (violations.length === 0) continue;
    total += violations.length;
    console.log(`\n${label} (${violations.length}):`);
    for (const v of violations) console.log(`  ${v}`);
  }

  if (total === 0) {
    console.log(
      `PASS: doc-drift clean (0 dangling anchors, 0 dangling doc references, 0 planning-vocabulary hits, 0 scenario drift)`,
    );
    process.exit(0);
  }
  console.log(`\nFAIL: ${total} doc-drift violation(s)`);
  process.exit(1);
}

run();
