import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(root, ".claude", "hooks", "pretooluse-rules.mjs");
const stopHook = join(root, ".claude", "hooks", "stop-static-check.mjs");
const reminderHook = join(root, ".claude", "hooks", "reminders.mjs");
const formatHook = join(root, ".claude", "hooks", "format-edited-file.mjs");
const DOC = "docs/standards/frontend-architecture.md";

const edit = (path, newString) => ({
  tool_name: "Edit",
  tool_input: {
    file_path: join(root, path),
    old_string: "x",
    new_string: newString,
  },
});

const fixtures = [
  {
    name: "deny: inline style object in a module component",
    payload: edit(
      "src/web/modules/demo/components/X.tsx",
      '<div style={{ gap: 4 }} className="flex" />',
    ),
    deny: ["Tailwind", "The only-shadcn rule"],
  },
  {
    name: "deny: hex colour in a module component",
    payload: edit(
      "src/web/modules/demo/components/Badge.tsx",
      '<span className="text-[#ff0000]" />',
    ),
    deny: ["tokens.css", "The only-shadcn rule"],
  },
  {
    name: "deny: Radix import outside components/ui",
    payload: edit(
      "src/web/modules/demo/components/Menu.tsx",
      'import { DropdownMenu } from "@radix-ui/react-dropdown-menu";',
    ),
    deny: ["Radix", "The only-shadcn rule"],
  },
  {
    name: "deny: new .tsx file outside the allowed folders",
    payload: {
      tool_name: "Write",
      tool_input: {
        file_path: join(root, "src/web/widgets/Panel.tsx"),
        content: "export function Panel() {\n  return null;\n}\n",
      },
    },
    deny: ["routes", "Layer definitions"],
  },
  {
    name: "deny: new server file outside a module folder",
    payload: {
      tool_name: "Write",
      tool_input: {
        file_path: join(root, "src/server/routes/widgets.route.ts"),
        content: "export const widgets = [];\n",
      },
    },
    deny: ["src/server/modules/<module>/"],
    doc: "docs/standards/backend-modules.md",
  },
  {
    name: "deny: new module file with a name outside the layout",
    payload: {
      tool_name: "Write",
      tool_input: {
        file_path: join(root, "src/server/modules/push/push-helpers.ts"),
        content: "export const helpers = [];\n",
      },
    },
    deny: ["<name>.service.ts"],
    doc: "docs/standards/backend-modules.md",
  },
  {
    name: "deny: new module routes file, the controller defines the routes",
    payload: {
      tool_name: "Write",
      tool_input: {
        file_path: join(root, "src/server/modules/push/push.routes.ts"),
        content: "export const routes = [];\n",
      },
    },
    deny: ["<name>.controller.ts", "data/<name>.schema.ts"],
    doc: "docs/standards/backend-modules.md",
  },
  {
    name: "deny: window.fetch outside a query file",
    payload: edit(
      "src/web/modules/demo/containers/BoardContainer.tsx",
      'const res = await window.fetch("/api/board");',
    ),
    deny: ["query file", "Import matrix"],
  },
  {
    name: "deny: module file outside the six layer folders",
    payload: edit(
      "src/web/modules/demo/utils/format.ts",
      "export const one = 1;",
    ),
    deny: ["index.ts", "Layer definitions"],
  },
  {
    name: "deny: style prop in a web root .tsx file",
    payload: edit("src/web/main.tsx", "<div style={{ gap: 4 }} />"),
    deny: ["Tailwind", "The only-shadcn rule"],
  },
  {
    name: "allow: style prop in a viewer file",
    payload: edit("src/web/viewer/ViewerDoc.tsx", "<h1 style={h1Style} />"),
  },
  {
    name: "allow: style prop in viewer-main.tsx",
    payload: edit("src/web/viewer-main.tsx", "<p style={bodyStyle} />"),
  },
  {
    name: "allow: fetch and hex colour in terminal-main.ts",
    payload: edit(
      "src/web/terminal-main.ts",
      'const res = await fetch("/api/terminal"); const bg = "#0b0b0c";',
    ),
  },
  {
    name: "allow: style prop in a components/ui file",
    payload: edit(
      "src/web/components/ui/progress.tsx",
      "<div style={{ width: 4 }} />",
    ),
  },
  {
    name: "allow: style prop in a dnd component",
    payload: edit(
      "src/web/modules/board/components/dnd/Overlay.tsx",
      "<div style={{ width: 4 }} />",
    ),
  },
  {
    name: "allow: hex colour in the web app manifest",
    payload: edit("src/web/public/manifest.json", '"theme_color": "#0b0b0c"'),
  },
  {
    name: "allow: Radix import inside components/ui",
    payload: edit(
      "src/web/components/ui/dropdown-menu.tsx",
      'import { DropdownMenu } from "radix-ui";',
    ),
  },
];

const write = (path, session) => ({
  tool_name: "Write",
  session_id: session,
  tool_input: { file_path: join(root, path), content: "export {};\n" },
});
const NEW_SERVICE = "src/server/modules/demo/demo.service.ts";
const SERVICE_RULES = [
  ".claude/rules/backend-modules.md",
  ".claude/rules/backend-service.md",
];
const ONCE = "one time for each rule file";

const denyOnceFixtures = [
  {
    name: "deny once: first new file under rule files names each rule file",
    payload: write(NEW_SERVICE, "s1"),
    deny: SERVICE_RULES,
    doc: ONCE,
  },
  {
    name: "deny once: the second Write of that session is allowed",
    payload: write(NEW_SERVICE, "s1"),
  },
  {
    name: "deny once: a new session is denied again",
    payload: write(NEW_SERVICE, "s2"),
    deny: SERVICE_RULES,
    doc: ONCE,
  },
  {
    name: "deny once: a Write over a file that exists is allowed",
    payload: write("src/server/modules/push/push.service.ts", "s3"),
  },
  {
    name: "deny once: an Edit is allowed",
    payload: {
      ...edit("src/server/modules/push/push.service.ts", "x"),
      session_id: "s4",
    },
  },
  {
    name: "deny once: a new file that no rule matches gives no output",
    payload: write("notes/new-note.md", "s5"),
  },
  {
    name: "deny once: no session id allows the Write",
    payload: write(NEW_SERVICE, undefined),
  },
];

const markerDir = mkdtempSync(join(tmpdir(), "dispatch-markers-"));

/**
 * Run the hook on one payload and return the error list for its fixture.
 *
 * @remarks An allowed call must print nothing. The deny-once cases share one scratch marker
 * folder, so they run in list order.
 */
function check({ payload, deny, doc = DOC }) {
  const run = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: root,
      DISPATCH_HOOK_MARKER_DIR: markerDir,
    },
  });
  if (run.status !== 0) return [`exit ${run.status}: ${run.stderr}`];
  if (!deny) {
    return run.stdout ? [`expected no output, got ${run.stdout}`] : [];
  }
  const out = JSON.parse(run.stdout || "{}").hookSpecificOutput ?? {};
  const errors = [];
  if (out.permissionDecision !== "deny") errors.push("expected deny");
  for (const word of [...deny, doc]) {
    if (!out.permissionDecisionReason?.includes(word)) {
      errors.push(`reason does not name "${word}"`);
    }
  }
  return errors;
}

const oxlintErrorLine =
  "src/shared/__ox-shape.ts:1:1: error eslint(no-debugger): `debugger` statement is not allowed help: Remove the debugger statement";
const oxlintParseErrorLine =
  "src/shared/__ox-shape.ts:1:11: error: Unexpected token";
const gateErrorLine =
  "companion-tests: src/server/modules/demo/demo.service.ts has no test.";
const GATES_PASS = {
  "web-layout": "exit 0",
  "companion-tests": "exit 0",
  "check-exemptions": "exit 0",
};

const typecheckErrorLine = "error TS2304: Cannot find name 'x'.";
const failingTypecheck = {
  ...GATES_PASS,
  "format:check": "exit 0",
  lint: "exit 0",
  typecheck: 'echo "$TYPECHECK_ERROR"; exit 1',
  depcruise: "exit 0",
  "lint:typed": "exit 1",
};

const stopCases = [
  {
    name: "a card can stop when typecheck and typed lint would fail",
    env: { DISPATCH_CARD_ID: "LOCAL-1" },
    payload: { stop_hook_active: false },
    dirty: true,
    block: false,
    scripts: failingTypecheck,
  },
  {
    name: "a lint error blocks the stop in a card",
    env: { DISPATCH_CARD_ID: "LOCAL-1" },
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
    report: oxlintErrorLine,
    scripts: {
      ...failingTypecheck,
      lint: `printf '%s\\n' '${oxlintErrorLine}'; exit 1`,
    },
  },
  {
    name: "a typecheck error blocks the stop outside a card",
    env: { TYPECHECK_ERROR: typecheckErrorLine },
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
    report: typecheckErrorLine,
    scripts: failingTypecheck,
  },
  {
    name: "stop skip: DISPATCH_SKIP_STOP_CHECK=1",
    env: { DISPATCH_SKIP_STOP_CHECK: "1" },
    payload: { stop_hook_active: false },
    dirty: true,
    block: false,
  },
  {
    name: "stop skip: stop_hook_active is true",
    env: {},
    payload: { stop_hook_active: true },
    dirty: true,
    block: false,
  },
  {
    name: "stop skip: bad input exits 0 and runs no check",
    env: {},
    payload: "not json",
    dirty: true,
    block: false,
  },
  {
    name: "stop skip: working tree has no changes",
    env: {},
    payload: { stop_hook_active: false },
    dirty: false,
    block: false,
  },
  {
    name: "stop skip: a check past the timeout is killed and allows the stop",
    env: { DISPATCH_STOP_CHECK_TIMEOUT_MS: "500" },
    payload: { stop_hook_active: false },
    dirty: true,
    block: false,
    scripts: { ...GATES_PASS, "format:check": "sleep 5; exit 1" },
  },
  {
    name: "stop skip: a step that exits 75 reports no free slot and allows the stop",
    env: {},
    payload: { stop_hook_active: false },
    dirty: true,
    block: false,
    notice: "no free check slot",
    scripts: { ...GATES_PASS, "format:check": "exit 75" },
  },
  {
    name: "stop block: changes and no skip run the failing check",
    env: {},
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
  },
  {
    name: "stop block: an oxlint error line is reported in the error list",
    env: {},
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
    report: oxlintErrorLine,
    scripts: {
      ...GATES_PASS,
      "format:check": "exit 0",
      lint: `printf '%s\\n' '${oxlintErrorLine}'; exit 1`,
    },
  },
  {
    name: "stop block: an oxlint parse error line is reported in the error list",
    env: {},
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
    report: oxlintParseErrorLine,
    scripts: {
      ...GATES_PASS,
      "format:check": "exit 0",
      lint: `printf '%s\\n' '${oxlintParseErrorLine}'; exit 1`,
    },
  },
  {
    name: "stop block: a gate script line is reported in the error list",
    env: {},
    payload: { stop_hook_active: false },
    dirty: true,
    block: true,
    report: gateErrorLine,
    scripts: {
      ...GATES_PASS,
      "companion-tests": `printf '%s\\n' '${gateErrorLine}' >&2; exit 1`,
    },
  },
];

/**
 * Run the Stop hook in a scratch git repository and return the error list for one case.
 *
 * @remarks The scratch repository has only the npm scripts that the case names, so a guard that does not skip makes the hook exit 2 on the first missing step.
 */
function checkStop({ env, payload, dirty, block, scripts, notice, report }) {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-stop-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    if (scripts) {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts }));
    }
    if (dirty) writeFileSync(join(dir, "change.txt"), "x\n");
    const childEnv = { ...process.env, CLAUDE_PROJECT_DIR: dir };
    delete childEnv.DISPATCH_SKIP_STOP_CHECK;
    delete childEnv.DISPATCH_CARD_ID;
    delete childEnv.DISPATCH_CHECK_CLASS;
    delete childEnv.CI;
    delete childEnv.DISPATCH_ALLOW_HEAVY_CHECKS;
    const run = spawnSync(process.execPath, [stopHook], {
      input: typeof payload === "string" ? payload : JSON.stringify(payload),
      encoding: "utf8",
      env: { ...childEnv, ...env },
    });
    if (report) {
      return run.status === 2 && run.stderr.includes(`Error lines:\n${report}`)
        ? []
        : [
            `expected exit 2 with "${report}" as an error line, got exit ${run.status}`,
          ];
    }
    if (block) {
      return run.status === 2 && run.stderr.includes("static checks failed")
        ? []
        : [`expected exit 2 with the check tail, got exit ${run.status}`];
    }
    if (notice) {
      return run.status === 0 && run.stderr.includes(notice)
        ? []
        : [`expected exit 0 with "${notice}", got exit ${run.status}`];
    }
    return run.status === 0 && !run.stdout && !run.stderr
      ? []
      : [`expected a silent exit 0, got exit ${run.status}: ${run.stderr}`];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Run the formatter hook on a config file, a `.claude/` file and a control source file in a scratch project.
 *
 * @remarks The scratch project links the repo `node_modules`, so the control file proves oxfmt ran and the skipped files prove the skip list.
 */
function checkFormatter() {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-format-"));
  try {
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    mkdirSync(join(dir, ".claude"));
    const files = [
      ["package.yaml", "a:   1\n", false],
      [".oxfmtrc.json", '{  "a":1}\n', false],
      [".claude/x.mjs", "const  a =  1\n", false],
      ["src.ts", "const  a =  1\n", true],
    ];
    const errors = [];
    for (const [path, text, formatted] of files) {
      writeFileSync(join(dir, path), text);
      const run = spawnSync(process.execPath, [formatHook], {
        input: JSON.stringify({
          tool_name: "Edit",
          tool_input: { file_path: join(dir, path) },
        }),
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
      const changed = readFileSync(join(dir, path), "utf8") !== text;
      if (run.status !== 0) errors.push(`${path}: exit ${run.status}`);
      if (changed !== formatted) {
        errors.push(
          `${path}: expected ${formatted ? "formatted" : "untouched"}`,
        );
      }
    }
    return errors;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const bash = (command, session) => ({
  tool_name: "Bash",
  session_id: session,
  tool_input: { command },
});
const TMUX_TEST = "src/server/adapters/zz-new.test.ts";

const reminderCases = [
  {
    name: "remind: a new tmux test names TIMING_FILES",
    payload: { ...edit(TMUX_TEST, "env.TMUX_TMPDIR = dir;"), session_id: "r1" },
    note: "TIMING_FILES",
  },
  {
    name: "remind: the second match of that session is silent",
    payload: { ...edit(TMUX_TEST, "env.TMUX_TMPDIR = dir;"), session_id: "r1" },
  },
  {
    name: "remind: a test that TIMING_FILES lists is silent",
    payload: {
      ...edit("src/server/shared/exec/exec.test.ts", "performance.now()"),
      session_id: "r2",
    },
  },
  {
    name: "remind: a test edit with no timing signal is silent",
    payload: { ...edit(TMUX_TEST, "assert.equal(a, 1);"), session_id: "r3" },
  },
  {
    name: "remind: a visual baseline update names the CI run",
    payload: bash("npm run test:visual:update", "r4"),
    note: "CI run",
  },
  {
    name: "remind: another command is silent",
    payload: bash("npm test", "r5"),
  },
  {
    name: "remind: bad input is silent",
    payload: "not json",
  },
];

/**
 * Run the reminder hook on one payload and return the error list for its case.
 *
 * @remarks The cases share the scratch marker folder of the deny-once cases and use their own session ids.
 */
function checkReminder({ payload, note }) {
  const run = spawnSync(process.execPath, [reminderHook], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: root,
      DISPATCH_HOOK_MARKER_DIR: markerDir,
    },
  });
  if (run.status !== 0) return [`exit ${run.status}: ${run.stderr}`];
  if (!note) return run.stdout ? [`expected no output, got ${run.stdout}`] : [];
  const context = JSON.parse(run.stdout || "{}").hookSpecificOutput
    ?.additionalContext;
  return context?.includes(note) ? [] : [`note does not name "${note}"`];
}

let failed = 0;
const cases = [
  ...reminderCases.map((reminderCase) => [reminderCase, checkReminder]),
  ...[...fixtures, ...denyOnceFixtures].map((fixture) => [fixture, check]),
  ...stopCases.map((stopCase) => [stopCase, checkStop]),
  [
    {
      name: "format skip: config and .claude files untouched, source formatted",
    },
    checkFormatter,
  ],
];
for (const [fixture, run] of cases) {
  const errors = run(fixture);
  if (errors.length > 0) failed += 1;
  console.log(
    `${errors.length ? "FAIL" : "ok  "} ${fixture.name}${errors.length ? `: ${errors.join("; ")}` : ""}`,
  );
}
console.log(
  failed
    ? `FAIL: ${failed} of ${cases.length} hook cases`
    : `PASS: ${fixtures.length + denyOnceFixtures.length} PreToolUse fixtures, ${reminderCases.length} reminder cases, ${stopCases.length} Stop cases, 1 formatter case`,
);
rmSync(markerDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
