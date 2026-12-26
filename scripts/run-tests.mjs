import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { constants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  checkLeftovers,
  realCleanupEnabled,
} from "../src/server/test-support/process-cleanup.ts";

const TIMING_FILES = [
  "scripts/with-check-slot.test.mjs",
  "src/server/adapters/calendar-helper.test.ts",
  "src/server/adapters/markers/parse.test.ts",
  "src/server/adapters/markers/watcher-meters-tick.test.ts",
  "src/server/adapters/markers/watcher-pane-sink.test.ts",
  "src/server/adapters/markers/watcher-scope.test.ts",
  "src/server/adapters/poller.test.ts",
  "src/server/bootstrap/account-move-stuck-tmux.test.ts",
  "src/server/bootstrap/account-move-tmux.test.ts",
  "src/server/bootstrap/account-switch-tmux.test.ts",
  "src/server/bootstrap/boot-orchestrator-cards-tmux.test.ts",
  "src/server/bootstrap/boot-resume-tmux.test.ts",
  "src/server/bootstrap/shutdown.test.ts",
  "src/server/routes/session-input-route.test.ts",
  "src/server/services/domain/loop-progress.test.ts",
  "src/server/services/domain/prd-progress.test.ts",
  "src/server/services/orchestration/pause-resume-input.test.ts",
  "src/server/services/orchestration/pr-review-cap-stop.test.ts",
  "src/server/services/orchestration/pr-review-sandbox.test.ts",
  "src/server/services/orchestration/pr-review-stream.test.ts",
  "src/server/services/orchestration/resume-session.test.ts",
  "src/server/services/orchestration/run-claude.test.ts",
  "src/server/services/orchestration/session-account-move.test.ts",
  "src/server/services/orchestration/session-account-restart.test.ts",
  "src/server/modules/sessions/session-park-tmux.service.test.ts",
  "src/server/services/orchestration/session-release.test.ts",
  "src/server/services/orchestration/start-session-reattach.test.ts",
  "src/server/services/orchestration/steps.test.ts",
  "src/server/services/orchestration/supervisor-actions.test.ts",
  "src/server/services/orchestration/supervisor-handoff.test.ts",
  "src/server/services/orchestration/supervisor-limit.test.ts",
  "src/server/services/orchestration/supervisor-record.test.ts",
  "src/server/services/orchestration/supervisor-send.test.ts",
  "src/server/shared/exec/exec.test.ts",
  "src/server/shared/tmux/status-line.test.ts",
  "src/server/shared/tmux/tmux-env.test.ts",
  "src/server/shared/tmux/tmux-pane-border.test.ts",
  "src/server/shared/tmux/tmux-session-env.test.ts",
  "src/server/shared/tmux/tmux-window-size.test.ts",
  "src/server/sources/calendar/ics.test.ts",
  "src/server/test-support/fake-claude-tui.test.ts",
  "src/server/test-support/hooks-subagent-pause.test.ts",
  "src/shared/profile.test.ts",
];

const WEB_ENV = { TSX_TSCONFIG_PATH: "src/web/tsconfig.json" };

const UNIT_PASSES = [
  { patterns: ["src/server/**/*.test.ts", "src/shared/**/*.test.ts"] },
  { patterns: ["src/web/**/*.test.ts"], env: WEB_ENV },
  { patterns: ["eslint-local/**/*.test.ts"] },
  { patterns: ["evals/**/*.test.ts"] },
  { patterns: ["scripts/**/*.test.mjs"] },
];

const inCard = Boolean(process.env.DISPATCH_CARD_ID);
const guard = new URL(
  "../src/server/test-support/spawn-guard.ts",
  import.meta.url,
);
const orchestration = "src/server/services/orchestration";

function allowed(file) {
  if (!inCard) return true;
  const path = existsSync(file) ? realpathSync(file) : resolve(file);
  if (
    path !== resolve(orchestration, "stream-session.test.ts") &&
    path !== resolve(orchestration, "stream-session-owner.test.ts")
  )
    return true;
  console.error(
    `Refused in a card session: ${file} can kill real processes. Rule: docs/standards/card-checks.md, Test safety.`,
  );
  return false;
}

/**
 * Run the files and return the exit code.
 *
 * @remarks Only TypeScript files load tsx, so the `.mjs` script tests run under plain Node. A card shell can inherit `NODE_ENV=production` from the service, which breaks React `act`, so that value becomes `test`.
 */
export function nodeTest(run, files, env = {}) {
  const nodeEnv = process.env.NODE_ENV;
  const imports =
    inCard || files.some((file) => file.endsWith(".ts"))
      ? ["--import", "tsx"]
      : [];
  if (inCard) imports.push("--import", guard.href);
  const childEnv = {
    ...process.env,
    NODE_ENV: !nodeEnv || nodeEnv === "production" ? "test" : nodeEnv,
    ...env,
  };
  delete childEnv.DISPATCH_DIR;
  return run([...imports, "--test", ...files], {
    stdio: "inherit",
    env: childEnv,
  });
}

async function unit(run) {
  const timing = new Set(TIMING_FILES);
  for (const { patterns, env } of UNIT_PASSES) {
    const files = patterns
      .flatMap((pattern) => globSync(pattern))
      .filter((file) => !timing.has(file))
      .filter(allowed)
      .sort();
    if (inCard && !files.length) continue;
    const code = await nodeTest(run, files, env);
    if (code !== 0) return code;
  }
  return 0;
}

/**
 * Run each timing file alone, one after another, and run a failed file one more time.
 *
 * @remarks A timing file fails the run only when it fails twice in a row, because a single failure of a tmux or wall-clock test is most often load from another suite on the machine. A listed file that does not exist fails the run, so a rename never drops a test from both suites.
 */
export async function timing(run, files) {
  const missing = files.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    const paths = missing.map((file) => JSON.stringify(file)).join(", ");
    const hint = missing.some((file) => /\s/.test(file))
      ? " One argument holds several paths. zsh does not split a variable by default. Use ${=VAR}."
      : "";
    console.error(`✖ 0 tests ran, no test file matches: ${paths}${hint}`);
    return 2;
  }
  const failed = [];
  for (const file of files) {
    const env = file.startsWith("src/web/") ? WEB_ENV : {};
    if ((await nodeTest(run, [file], env)) === 0) continue;
    console.error(`test:timing: ${file} failed, retrying once`);
    if ((await nodeTest(run, [file], env)) !== 0) failed.push(file);
  }
  if (failed.length > 0) {
    console.error(`test:timing: failed twice: ${failed.join(", ")}`);
    return 1;
  }
  return 0;
}

/**
 * Keep the files of one shard, or all files when `spec` is not set.
 *
 * @remarks `spec` is `<index>/<count>` with an index from 1. A spec that selects no shard returns null, so a typing error in the CI matrix cannot pass with zero tests.
 */
export function shard(files, spec) {
  if (!spec) return files;
  const [index, count] = spec.split("/").map(Number);
  if (!Number.isInteger(index) || !Number.isInteger(count)) return null;
  if (index < 1 || index > count) return null;
  return files.filter((_, position) => position % count === index - 1);
}

function tests(run) {
  const [mode, ...files] = process.argv.slice(2);
  if (mode === "unit") return unit(run);
  if (mode === "timing" && !files.length) {
    const spec = process.env.DISPATCH_TIMING_SHARD;
    const selected = shard(TIMING_FILES.filter(allowed), spec);
    if (selected) return timing(run, selected);
    console.error(`DISPATCH_TIMING_SHARD must be <index>/<count>: ${spec}`);
    return 2;
  }
  if ((mode === "file" || mode === "timing") && files.length) {
    if (!files.every(allowed)) return 2;
    return timing(run, files);
  }
  console.error(
    "usage: run-tests.mjs unit | timing [files...] | file <files...>",
  );
  return 2;
}

export function cancellation(forward, exit, schedule) {
  let cancelled = false;
  return (signal) => {
    if (cancelled) return exit(128 + constants.signals[signal]);
    cancelled = true;
    forward(signal);
    schedule(() => forward("SIGKILL"));
  };
}

function readManifest(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    });
}

export function createRunner(manifest, start = spawn) {
  const interrupted = new Error("Test run cancelled");
  let child;
  let rejectRun;
  let timer;
  let signalCode;
  const cancel = cancellation(
    (signal) => {
      signalCode ??= 128 + constants.signals[signal];
      child?.kill(signal);
      if (signal === "SIGKILL") rejectRun?.(interrupted);
    },
    (code) => process.exit(code),
    (expire) => {
      if (child) timer = setTimeout(expire, 3000);
    },
  );
  function run(args, options) {
    if (signalCode) return Promise.reject(interrupted);
    return new Promise((resolve, reject) => {
      options.env.DISPATCH_TEST_MANIFEST = manifest;
      rejectRun = reject;
      child = start(process.execPath, args, options);
      function finish(code) {
        clearTimeout(timer);
        child = undefined;
        rejectRun = undefined;
        if (signalCode) reject(interrupted);
        else resolve(code ?? 1);
      }
      child.once("error", () => finish(1));
      child.once("exit", finish);
    });
  }
  return {
    run,
    cancel,
    interrupted,
    get signalCode() {
      return signalCode;
    },
  };
}

async function monitoredTests() {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-run-"));
  const manifest = join(dir, "manifest");
  const runner = createRunner(manifest);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => runner.cancel(signal));
  }
  try {
    let code;
    try {
      code = await tests(runner.run);
    } catch (error) {
      if (error !== runner.interrupted) throw error;
    }
    await sleep(3000);
    const leaked = checkLeftovers(readManifest(manifest));
    return runner.signalCode ?? (leaked ? 1 : code);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  if (realCleanupEnabled(process.env)) process.exit(await monitoredTests());
  process.exit(
    await tests(
      (args, options) => spawnSync(process.execPath, args, options).status ?? 1,
    ),
  );
}
