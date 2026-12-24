import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  checkLeftovers,
  createRegistry,
  realCleanupEnabled,
} from "./process-cleanup.js";

const root = "/tmp/dispatch-test-Ab12Cd";
const dispatchDir = root + "/dispatch";
const env = { CI: "1", DISPATCH_TEST_MANIFEST: "manifest" };

function fakeHost() {
  const calls: string[] = [];
  const manifest: unknown[] = [];
  const events = new EventEmitter();
  return {
    events,
    manifest,
    calls,
    pid: 10,
    ppid: 9,
    append: (file: string, line: string) => {
      assert.equal(file, env.DISPATCH_TEST_MANIFEST);
      manifest.push(JSON.parse(line));
    },
    exit: (code: number) => calls.push(`exit ${code}`),
    remove: (dir: string) => calls.push(dir),
    socket: (file: string): boolean => file === "",
    list: () => "",
    signal: (pid: number, name: string) => calls.push(`${pid} ${name}`),
    wait: () => calls.push("wait"),
    tmux: (args: string[]): string | undefined => {
      calls.push(args.join(" "));
      return "42";
    },
    report: (line: string) => calls.push(line),
  };
}

function setup() {
  const host = fakeHost();
  const register = createRegistry(host);
  const cleanup = register(root, dispatchDir, env);
  const record = host.manifest[0] as {
    name: string;
    label: string;
    sockets: string[];
  };
  return { host, register, cleanup, record };
}

void test("only a nonempty CI enables registration", () => {
  const host = fakeHost();
  const register = createRegistry(host);
  assert.equal(realCleanupEnabled({}), false);
  assert.equal(realCleanupEnabled({ CI: "0" }), true);
  assert.equal(register(root, dispatchDir, { ...env, CI: "" }), undefined);
  assert.deepEqual(host.events.eventNames(), []);
  assert.equal(host.manifest.length, 0);
  assert.equal(host.calls.length, 0);
});

void test("manifest uses the adapter label and both socket locations", async () => {
  const previous = process.env.DISPATCH_DIR;
  process.env.DISPATCH_DIR = dispatchDir;
  try {
    const { TMUX_SERVER_ARGS } = await import("../shared/tmux/index.js");
    const { record } = setup();
    assert.deepEqual(["-L", record.label], TMUX_SERVER_ARGS);
    assert.equal(record.name, "dispatch-test-Ab12Cd");
    assert.deepEqual(
      record.sockets,
      ["/tmp", root].map(
        (dir) => `${dir}/tmux-${process.getuid!()}/${record.label}`,
      ),
    );
  } finally {
    if (previous === undefined) delete process.env.DISPATCH_DIR;
    else process.env.DISPATCH_DIR = previous;
  }
});

void test("resume and terminate only exact matches outside the ancestor chain", () => {
  const { host, cleanup, record } = setup();
  const rows = `10 9 node ${root}
9 8 runner ${root}
8 7 gate ${root}
7 1 parent ${root}
11 1 node /tmp/dispatch-test-Zz99Zz/bin
12 1 tmux -L dsp-LOCAL-419
13 1 tmux -L ${record.label}0
14 1 node ${root}-extra
15 1 tmux ${record.label}
16 1 stopped ${root}/bin/tool`;
  let first = true;
  host.list = () => {
    if (!first) return rows;
    first = false;
    return rows + `\n17 1 tmux -L ${record.label} attach`;
  };
  cleanup!();
  host.events.emit("exit");
  assert.deepEqual(host.calls, [
    "16 SIGCONT",
    "17 SIGCONT",
    "16 SIGTERM",
    "17 SIGTERM",
    "wait",
    "16 SIGKILL",
    root,
  ]);
});

void test("one handler drains both folders before exit and respects other listeners", () => {
  for (const other of [true, false]) {
    const { register, host, record } = setup();
    const second = "/tmp/dispatch-test-Xy1234";
    register(second, second + "/dispatch", env);
    host.calls.length = 0;
    host.socket = (file) => file === record.sockets[1];
    assert.equal(host.events.listenerCount("SIGTERM"), 1);
    if (other) host.events.on("SIGTERM", () => {});
    host.events.emit("SIGTERM");
    if (other) assert.equal(host.calls.length, 0);
    else assert.equal(host.calls.at(-1), "exit 143");
    host.events.emit("exit");
    assert.deepEqual(host.calls, [
      `-S ${record.sockets[1]} kill-server`,
      root,
      second,
      ...(other ? [] : ["exit 143"]),
    ]);
  }
});

void test("the signal listener stays installed and prevents a nested drain", () => {
  const { host, register } = setup();
  const second = "/tmp/dispatch-test-Xy1234";
  register(second, second + "/dispatch", env);
  host.calls.length = 0;
  host.remove = (dir) => {
    if (dir === root) {
      host.calls.push(`listeners ${host.events.listenerCount("SIGTERM")}`);
      host.events.emit("SIGTERM");
      host.events.emit("SIGINT");
    }
    return host.calls.push(dir);
  };
  host.events.emit("SIGTERM");
  assert.deepEqual(host.calls, ["listeners 1", root, second, "exit 143"]);
  assert.equal(host.events.listenerCount("SIGTERM"), 0);
});

void test("exit removes folders even if ps or a signal fails", () => {
  const { host } = setup();
  host.list = () => {
    throw new Error("missing ps");
  };
  host.events.emit("exit");
  assert.deepEqual(host.calls, [root]);
  const next = setup();
  next.host.list = () => `20 1 node ${root}`;
  next.host.signal = () => {
    throw new Error("ESRCH");
  };
  next.host.events.emit("SIGHUP");
  assert.deepEqual(next.host.calls.slice(-2), [root, "exit 129"]);
});

void test("the check reports live sockets and processes and ignores a clean run", () => {
  const { host, record } = setup();
  assert.equal(checkLeftovers([record, record], host), false);
  assert.deepEqual(host.calls, [
    "Leftover check: looked for 1 test folder and 1 tmux label, 0 left. Cleanup stopped 0 processes and 0 tmux servers.",
  ]);
  host.calls.length = 0;
  host.socket = (file) => file === record.sockets[0];
  host.list = () => `20 1 node ${root}/bin`;
  assert.equal(checkLeftovers([record], host), true);
  assert.ok(
    host.calls.includes(`-S ${record.sockets[0]} list-sessions -F #{pid}`),
  );
  assert.ok(host.calls.includes(`-S ${record.sockets[0]} kill-server`));
  assert.ok(host.calls.some((line) => /42.*tmux/.test(line)));
  assert.ok(host.calls.some((line) => /20.*node/.test(line)));
  assert.ok(host.calls.includes("20 SIGKILL"));
  assert.deepEqual(
    host.calls.filter((line) => line.startsWith("Leftover check:")),
    [
      "Leftover check: looked for 1 test folder and 1 tmux label, 2 left. Cleanup stopped 0 processes and 0 tmux servers.",
    ],
  );
  assert.equal(host.manifest.length, 1);
});

void test("a failed process listing fails the check and stays silent on exit", () => {
  const { host, record } = setup();
  host.list = () => {
    throw new Error("missing ps");
  };
  assert.equal(checkLeftovers([record], host), true);
  assert.match(host.calls.shift()!, /ps/);
  assert.equal(
    host.calls.shift(),
    "Leftover check: looked for 1 test folder and 1 tmux label, unknown left. Cleanup stopped 0 processes and 0 tmux servers.",
  );
  host.events.emit("exit");
  assert.deepEqual(host.calls, [root]);
});

void test("empty and stats-only manifests need no process listing", () => {
  const host = fakeHost();
  host.list = () => {
    throw new Error("unexpected ps");
  };
  assert.equal(checkLeftovers([], host), false);
  const stats = [
    null,
    { processes: -1, servers: "bad" },
    { processes: 2, servers: 1 },
  ];
  assert.equal(checkLeftovers(stats, host), false);
  assert.deepEqual(host.calls, [
    "Leftover check: looked for 0 test folders and 0 tmux labels, 0 left. Cleanup stopped 0 processes and 0 tmux servers.",
    "Leftover check: looked for 0 test folders and 0 tmux labels, 0 left. Cleanup stopped 2 processes and 1 tmux server.",
  ]);
});

void test("cleanup totals count signalled pids and successful server stops once", () => {
  const { host, register, record } = setup();
  const second = "/tmp/dispatch-test-Xy1234";
  register(second, second + "/dispatch", env);
  host.list = () => `20 1 node ${root}/bin
21 1 node ${second}/bin`;
  host.socket = (file) => record.sockets.includes(file);
  host.tmux = (args) => (args[1] === record.sockets[0] ? "" : undefined);
  host.events.emit("exit");
  assert.equal(host.manifest.length, 4);
  const check = fakeHost();
  assert.equal(checkLeftovers(host.manifest, check), false);
  assert.deepEqual(check.calls, [
    "Leftover check: looked for 2 test folders and 2 tmux labels, 0 left. Cleanup stopped 2 processes and 1 tmux server.",
  ]);
});

void test("a failed stats append still removes the folder", () => {
  const { host, cleanup } = setup();
  host.list = () => `20 1 node ${root}/bin`;
  host.append = () => {
    throw new Error("manifest unavailable");
  };
  cleanup!();
  assert.equal(host.calls.at(-1), root);
});
