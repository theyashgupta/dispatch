import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { run } from "../../shared/exec/index.js";
import { CodexServer } from "./codex-server.service.js";

const command = [
  process.execPath,
  "--import",
  "tsx",
  "src/server/test-support/fake-codex-app-server.ts",
] as const;

test("find a detached server from another process and stop its group", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  mkdirSync(root + "/codex", { mode: 0o755 });
  const server = new CodexServer(root, command);
  const key = "a/b";
  t.after(async () => {
    await server.stop(key);
    rmSync(root, { recursive: true, force: true });
  });
  const [a, b] = await Promise.all([server.start(key), server.start(key)]);

  assert.deepEqual(a, b);
  assert.deepEqual(await server.start(key), a);
  const file = a.socketPath.replace(/\.sock$/, ".json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(root + "/codex").mode & 0o777, 0o700);
  const script =
    'import {CodexServer} from "./src/server/modules/providers/codex-server.service.ts"; process.stdout.write(JSON.stringify(await new CodexServer(process.argv[1]).find("a/b")))';
  const { stdout } = await run(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    script,
    root,
  ]);
  assert.deepEqual(JSON.parse(stdout), a);
  await server.stop(key);
  await server.stop(key);
  assert.throws(() => process.kill(-a.pid, 0), { code: "ESRCH" });
  assert.ok(!existsSync(file) && !existsSync(a.socketPath));
  writeFileSync(file, JSON.stringify({ ...a, pid: process.pid }));
  assert.equal(await server.find(key), undefined);
  await server.stop(key);
  assert.ok(process.kill(process.pid, 0));
});
test("reject long byte paths", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await assert.rejects(
    new CodexServer(root + "/" + "é".repeat(48), command).start("a"),
    /103/,
  );
});
test("clean up a start timeout", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const slow = new CodexServer(
    root,
    [process.execPath, "-e", "setInterval(()=>{},1000)", "-".repeat(2)],
    50,
  );
  await assert.rejects(slow.start("a"), /timeout/i);
  assert.equal(await slow.find("a"), undefined);
});

test("stop removes a helper that ignores SIGTERM after the leader exits", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  const marker = resolve(root, "helper.pid");
  const server = new CodexServer(root, [...command, "helper", marker]);
  t.after(async () => {
    await server.stop("group");
    rmSync(root, { recursive: true, force: true });
  });
  const { pid } = await server.start("group");
  const helper = Number(readFileSync(marker, "utf8"));
  assert.ok(helper > 1 && helper !== pid);
  assert.ok(process.kill(helper, 0));
  await server.stop("group");
  assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
  assert.throws(() => process.kill(helper, 0), { code: "ESRCH" });
});

test("find ignores broken JSON and stop removes the record", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const server = new CodexServer(root, command);
  const hash = createHash("sha256").update("broken").digest("hex").slice(0, 16);
  mkdirSync(resolve(root, "codex"));
  const file = resolve(root, "codex", hash + ".json");
  writeFileSync(file, '{"pid":');
  assert.equal(await server.find("broken"), undefined);
  await server.stop("broken");
  assert.equal(existsSync(file), false);
});

function processRecord(t: TestContext) {
  const root = mkdtempSync(resolve(".cx"));
  const key = "record";
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
  const file = resolve(root, "codex", hash + ".json");
  const socketPath = resolve(root, "codex", hash + ".sock");
  const pid = 45678;
  mkdirSync(resolve(root, "codex"));
  writeFileSync(file, JSON.stringify({ pid, socketPath }));
  const original = process.env.PATH;
  t.after(() => {
    process.env.PATH = original;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.PATH = root + ":" + original;
  function ps(output: string) {
    writeFileSync(resolve(root, "ps.list"), output);
    writeFileSync(resolve(root, "ps"), '#!/bin/sh\ncat "$0.list"\n', {
      mode: 0o700,
    });
  }
  return {
    server: new CodexServer(root, command, 50),
    file,
    key,
    pid,
    socketPath,
    ps,
    root,
  };
}
test("a reused process ID with no permission is not ours", async (t) => {
  const { server, key, file } = processRecord(t);
  t.mock.method(process, "kill", (_pid: number, signal: number) => {
    assert.equal(signal, 0);
    throw Object.assign(new Error("permission"), { code: "EPERM" });
  });
  assert.equal(await server.find(key), undefined);
  await server.stop(key);
  assert.equal(existsSync(file), false);
});
for (const owned of [true, false]) {
  test(
    "check the command of a surviving group member, owned " + String(owned),
    async (t) => {
      const { server, key, file, pid, socketPath, ps } = processRecord(t);
      ps(
        [
          pid + " node helper " + (owned ? socketPath : "other"),
          pid + 1 + " node " + socketPath,
        ].join("\n"),
      );
      const signals: string[] = [];
      t.mock.method(
        process,
        "kill",
        (target: number, signal: string | number) => {
          if (target === pid || signals.length)
            throw Object.assign(new Error("gone"), { code: "ESRCH" });
          assert.equal(target, -pid);
          if (signal !== 0) signals.push(String(signal));
          return true;
        },
      );
      if (owned) {
        await server.stop(key);
        assert.deepEqual(signals, ["SIGTERM"]);
        assert.equal(existsSync(file), false);
      } else {
        assert.equal(await server.find(key), undefined);
        await assert.rejects(server.stop(key), /group/);
        assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
          pid,
          socketPath,
        });
        assert.deepEqual(signals, []);
      }
    },
  );
}
test("a live leader without a socket is not ready and a second start waits", async (t) => {
  const { server, key, pid, socketPath, ps } = processRecord(t);
  ps("node " + socketPath);
  let stopped = false;
  t.mock.method(process, "kill", (target: number, signal: string | number) => {
    assert.equal(Math.abs(target), pid);
    if (stopped) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    if (signal === "SIGTERM") stopped = true;
    return true;
  });
  assert.equal(await server.find(key), undefined);
  await assert.rejects(server.start(key), /timeout/i);
  await server.stop(key);
  assert.ok(stopped);
});
test("save the record while waiting for a socket and remove it on timeout", async (t) => {
  const { key, file, root, ps, socketPath } = processRecord(t);
  rmSync(file);
  ps("node " + socketPath);
  const slow = new CodexServer(
    root,
    [process.execPath, "-e", "setTimeout(()=>{},3000)", "-".repeat(2)],
    100,
  );
  let recorded: boolean | undefined;
  const kill = process.kill.bind(process);
  t.mock.method(
    process,
    "kill",
    (target: number, signal: NodeJS.Signals | number) => {
      if (target > 0 && signal === 0) {
        recorded ??= existsSync(file);
      }
      return kill(target, signal);
    },
  );
  await assert.rejects(slow.start(key), /timeout/i);
  assert.ok(recorded);
  assert.equal(existsSync(file), false);
});

test("failed startup retains the record for an unverified surviving group", async (t) => {
  const { key, file, root, ps } = processRecord(t);
  rmSync(file);
  ps("test");
  const server = new CodexServer(
    root,
    [process.execPath, "-e", "process.exit(0)", "-".repeat(2)],
    100,
  );
  t.mock.method(process, "kill", (target: number, signal: string | number) => {
    assert.equal(signal, 0);
    if (target > 0) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    return true;
  });
  await assert.rejects(server.start(key), /group/);
  assert.ok(existsSync(file));
});

test("an inaccessible group does not block the session key", async (t) => {
  const { server, key, file, pid } = processRecord(t);
  t.mock.method(process, "kill", (target: number, signal: number) => {
    assert.equal(signal, 0);
    throw Object.assign(new Error("unavailable"), {
      code: target === pid ? "ESRCH" : "EPERM",
    });
  });
  assert.equal(await server.find(key), undefined);
  await server.stop(key);
  assert.equal(existsSync(file), false);
});

test("a replacement reports the old group without signaling it", async (t) => {
  const { key, pid, socketPath, file, ps, root } = processRecord(t);
  ps(pid + " node helper\n" + (pid + 1) + " node " + socketPath);
  const kill = process.kill.bind(process);
  t.mock.method(
    process,
    "kill",
    (target: number, signal: NodeJS.Signals | number) => {
      if (Math.abs(target) !== pid) return kill(target, signal);
      assert.equal(signal, 0);
      if (target === pid)
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    },
  );
  const server = new CodexServer(root, command);
  const next = await server.start(key);
  try {
    assert.equal(next.orphanGroup, pid);
    assert.notEqual(next.pid, pid);
    const record = { pid: next.pid, socketPath };
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), record);
    assert.deepEqual(await server.find(key), record);
    assert.deepEqual(await server.start(key), record);
  } finally {
    await server.stop(key);
  }
});

test("a failed replacement reports the old group", async (t) => {
  const { key, pid, root, ps } = processRecord(t);
  ps(pid + " node helper");
  t.mock.method(process, "kill", (target: number, signal: number) => {
    assert.equal(signal, 0);
    if (target === pid)
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    return true;
  });
  await assert.rejects(
    new CodexServer(root, [resolve(root, "missing")]).start(key),
    { code: "ENOENT", orphanGroup: pid },
  );
});

test("only a dead probe owner permits cleanup of a verified server", async (t) => {
  const { server, root, ps, pid } = processRecord(t);
  const file = (owner: number) =>
    resolve(root, "codex", "provider-status-" + owner + ".json");
  for (const owner of [123, 124])
    writeFileSync(
      file(owner),
      JSON.stringify({
        pid,
        socketPath: file(owner).replace(".json", ".sock"),
      }),
    );
  ps("node " + file(123).replace(".json", ".sock"));
  const signals: number[] = [];
  t.mock.method(process, "kill", (target: number, signal: string | number) => {
    if (target === 123 || (signals.length && Math.abs(target) === pid))
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    if (signal !== 0) signals.push(target);
    return true;
  });
  await server.stopAbandonedProbes();
  assert.deepEqual(signals, [-pid]);
  assert.equal(existsSync(file(123)), false);
  assert.equal(existsSync(file(124)), true);
});

test("startup cancellation stops a child before its socket is ready", async (t) => {
  const { root, file, ps, key, socketPath } = processRecord(t);
  rmSync(file);
  ps("node " + socketPath);
  const server = new CodexServer(
    root,
    [process.execPath, "-e", "setTimeout(()=>{},2000)", "-".repeat(2)],
    300,
  );
  const controller = new AbortController();
  const kill = process.kill.bind(process);
  t.mock.method(
    process,
    "kill",
    (pid: number, signal: NodeJS.Signals | number) => {
      if (pid > 0 && signal === 0) controller.abort(new Error("cancelled"));
      return kill(pid, signal);
    },
  );
  await assert.rejects(server.start(key, controller.signal), /cancelled/);
  assert.equal(existsSync(file), false);
});
