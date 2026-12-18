import test from "node:test";
import assert from "node:assert/strict";
import {
  findWorktreeProcesses,
  parseListenerPids,
  pidsWithCwdUnder,
  terminatePids,
  type TerminateDeps,
  type WorktreeProcessDeps,
} from "./worktree-processes.js";

const WS = "/Users/x/ws/LOCAL-248";

const CWD_TEXT = [
  "p100",
  "fcwd",
  `n${WS}`,
  "p101",
  `n${WS}/dispatch/src`,
  "p102",
  "n/Users/x/ws/LOCAL-24",
  "p103",
  "n/Users/x/ws/LOCAL-2480",
  "p104",
  `n${WS}-other`,
  "p105",
  "n/",
  "",
].join("\n");

void test("pidsWithCwdUnder matches the workspace and its subfolders only", () => {
  assert.deepEqual(pidsWithCwdUnder(CWD_TEXT, [WS]), [100, 101]);
});

void test("pidsWithCwdUnder does not let LOCAL-24 match LOCAL-248", () => {
  assert.deepEqual(
    pidsWithCwdUnder(
      `p1\nn/Users/x/ws/LOCAL-248\np2\nn/Users/x/ws/LOCAL-24/src\n`,
      ["/Users/x/ws/LOCAL-24"],
    ),
    [2],
  );
});

void test("pidsWithCwdUnder ignores a trailing slash on the root and a root that is not a real path", () => {
  assert.deepEqual(pidsWithCwdUnder(CWD_TEXT, [`${WS}/`]), [100, 101]);
  assert.deepEqual(pidsWithCwdUnder(CWD_TEXT, ["/", "", "relative"]), []);
});

void test("pidsWithCwdUnder matches a realpath root as well", () => {
  assert.deepEqual(
    pidsWithCwdUnder("p7\nn/private/var/ws/a\n", [
      "/var/ws/a",
      "/private/var/ws/a",
    ]),
    [7],
  );
});

void test("parseListenerPids reads each p line and skips the rest", () => {
  assert.deepEqual(parseListenerPids("p10\nn*:4710\np11\nnx\n"), [10, 11]);
  assert.deepEqual(parseListenerPids(""), []);
});

function finderDeps(
  over: Partial<WorktreeProcessDeps> & {
    cwd?: string;
    listen?: string;
    servers?: string;
  },
): WorktreeProcessDeps {
  return {
    panePids: () => Promise.resolve(new Map([["dsp-a", [200]]])),
    readTable: () =>
      Promise.resolve(
        new Map([
          [1, [100, 300, 400, 55]],
          [200, [201]],
          [201, [202]],
        ]),
      ),
    lsof: (args) =>
      Promise.resolve(
        args.includes("-Fpn")
          ? (over.cwd ?? "")
          : args.includes("-iTCP:4710")
            ? (over.listen ?? "")
            : (over.servers ?? "p100\np300\np400\np55\n"),
      ),
    realpath: (p) => Promise.resolve(p),
    ...over,
  };
}

void test("findWorktreeProcesses unions the pane trees with the cwd matches", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({ cwd: `p100\nn${WS}\np201\nn${WS}/x\n` }),
  );
  assert.deepEqual([...pids].sort(), [100, 200, 201, 202]);
});

void test("findWorktreeProcesses skips a cwd match whose parent is not pid 1 and keeps a detached tree", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({
      cwd: `p100\nn${WS}\np101\nn${WS}\np600\nn${WS}\n`,
      readTable: () =>
        Promise.resolve(
          new Map([
            [1, [100]],
            [100, [101]],
            [900, [600]],
          ]),
        ),
    }),
  );
  assert.deepEqual([...pids].sort(), [100, 101, 200]);
});

void test("findWorktreeProcesses spares a detached process with no TCP listener and every child of Dispatch or the 4710 holder", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({
      cwd: `p700\nn${WS}\np710\nn${WS}\np720\nn${WS}\n`,
      listen: "p710\n",
      servers: "p710\np720\n",
      readTable: () =>
        Promise.resolve(
          new Map([
            [1, [700, 710, 720]],
            [710, [711]],
            [process.pid, [730]],
            [200, [730]],
          ]),
        ),
    }),
  );
  assert.deepEqual([...pids].sort(), [200, 720]);
});

void test("findWorktreeProcesses drops every listener on port 4710", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({ cwd: `p100\nn${WS}\np400\nn${WS}\n`, listen: "p100\n" }),
  );
  assert.ok(!pids.includes(100));
  assert.ok(pids.includes(400));
});

void test("findWorktreeProcesses drops pid 1, the server and its parent", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({
      cwd: `p1\nn${WS}\np${process.pid}\nn${WS}\np${process.ppid}\nn${WS}\np300\nn${WS}\n`,
    }),
  );
  assert.ok(!pids.includes(1));
  assert.ok(!pids.includes(process.pid));
  assert.ok(!pids.includes(process.ppid));
  assert.ok(pids.includes(300));
});

void test("findWorktreeProcesses keeps the pane pids when lsof and the process table fail", async () => {
  const pids = await findWorktreeProcesses(
    WS,
    "dsp-a",
    finderDeps({ readTable: () => Promise.resolve(null) }),
  );
  assert.deepEqual(pids, [200]);
});

void test("findWorktreeProcesses matches the realpath of a symlinked workspace", async () => {
  const pids = await findWorktreeProcesses(
    "/var/ws/a",
    "dsp-none",
    finderDeps({
      cwd: "p55\nn/private/var/ws/a/sub\n",
      realpath: () => Promise.resolve("/private/var/ws/a"),
    }),
  );
  assert.deepEqual(pids, [55]);
});

function terminateDeps(survivors: Set<number>): {
  deps: TerminateDeps;
  sent: [number, string | number][];
} {
  const sent: [number, string | number][] = [];
  const alive = new Set([...survivors, 901, 902]);
  const deps: TerminateDeps = {
    graceMs: 300,
    sleep: () => Promise.resolve(),
    signal: (pid, signal) => {
      if (!alive.has(pid)) {
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      }
      if (signal === 0) return;
      sent.push([pid, signal]);
      if (signal === "SIGKILL" || !survivors.has(pid)) alive.delete(pid);
    },
  };
  return { deps, sent };
}

void test("terminatePids sends SIGTERM first and SIGKILL only to the survivors", async () => {
  const { deps, sent } = terminateDeps(new Set([902]));
  await terminatePids([901, 902, 903], deps);
  assert.deepEqual(sent, [
    [901, "SIGTERM"],
    [902, "SIGTERM"],
    [902, "SIGKILL"],
  ]);
});

void test("terminatePids refuses pid 1 and the server pid", async () => {
  const { deps, sent } = terminateDeps(new Set());
  await terminatePids([1, process.pid, process.ppid], deps);
  assert.deepEqual(sent, []);
});

void test("do not escalate to a pid reassigned during the grace period", async () => {
  const { deps, sent } = terminateDeps(new Set([902]));
  await terminatePids([902], deps, () => Promise.resolve([]));
  assert.deepEqual(sent, [[902, "SIGTERM"]]);
});
