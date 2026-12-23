import assert from "node:assert/strict";
import { test } from "node:test";
import { run, spawnDetached, ownedChildrenBusy } from "./exec.js";

test("run pipes input to the child's stdin and closes it", async () => {
  const { stdout } = await run("cat", [], { input: "hello stdin\n" });
  assert.equal(stdout, "hello stdin\n");
});

test("run without the input option leaves stdin alone", async () => {
  const { stdout } = await run("cat", ["/dev/null"], {});
  assert.equal(stdout, "");
});

test("run survives a child that exits before draining a large input", async () => {
  await assert.rejects(
    run("sh", ["-c", "exit 3"], { input: "x".repeat(300_000) }),
  );
  const { stdout } = await run("cat", [], { input: "still alive\n" });
  assert.equal(stdout, "still alive\n");
});

test("run with an empty input closes stdin so a reader finishes", async () => {
  const { stdout } = await run("cat", [], { input: "" });
  assert.equal(stdout, "");
});

test("a timeout escalates to SIGKILL for a child that ignores SIGTERM", async () => {
  const started = Date.now();
  await assert.rejects(
    run("sh", ["-c", "trap '' TERM; exec sleep 30"], {
      timeout: 500,
      killEscalationMs: 500,
    }),
    (err: unknown) => (err as { killed?: boolean }).killed === true,
  );
  assert.ok(Date.now() - started < 10_000, "the child outlived the escalation");
});

test("an aborted run with escalation settles only after a SIGTERM-ignoring child is killed", async () => {
  const controller = new AbortController();
  const started = Date.now();
  const pending = run("sh", ["-c", 'trap "" TERM; echo $$; sleep 30'], {
    signal: controller.signal,
    killEscalationMs: 300,
  });
  setTimeout(() => controller.abort(), 100);
  const error = (await pending.catch((err: unknown) => err)) as Error;
  assert.ok(error instanceof Error);
  assert.ok(Date.now() - started >= 350, "settled before the SIGKILL grace");
});

test("a run started with an already-aborted signal settles quickly even for a SIGTERM-ignoring child", async () => {
  const controller = new AbortController();
  controller.abort();
  const started = Date.now();
  const error = await run("sh", ["-c", 'trap "" TERM; sleep 30'], {
    signal: controller.signal,
    killEscalationMs: 300,
  }).catch((err: unknown) => err);
  assert.ok(error instanceof Error);
  assert.ok(Date.now() - started < 2000, "an aborted spawn lingered");
});

test("a run killed by its timeout rejects with killed set", async () => {
  const killedOf = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      (e: { killed?: boolean }) => e.killed,
    );
  assert.equal(await killedOf(run("sleep", ["5"], { timeout: 100 })), true);
  assert.equal(await killedOf(run("sh", ["-c", "exit 3"], {})), false);
});

test("onStderr receives the stderr chunks as strings and stderr is still captured", async () => {
  const chunks: unknown[] = [];
  const { stderr } = await run("sh", ["-c", "echo one >&2; echo two >&2"], {
    onStderr: (chunk) => chunks.push(chunk),
  });
  assert.ok(chunks.every((c) => typeof c === "string"));
  assert.equal(chunks.join(""), "one\ntwo\n");
  assert.equal(stderr, "one\ntwo\n");
});

test("onStdout receives the stdout chunks as strings and stdout is still captured", async () => {
  const chunks: unknown[] = [];
  const { stdout } = await run("sh", ["-c", "echo one; echo two"], {
    onStdout: (chunk) => chunks.push(chunk),
  });
  assert.ok(chunks.every((c) => typeof c === "string"));
  assert.equal(chunks.join(""), "one\ntwo\n");
  assert.equal(stdout, "one\ntwo\n");
});

test("a detached worker must send ready before the parent can leave", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnDetachedWorker } = await import("./index.js");
  const dir = mkdtempSync(join(tmpdir(), "stub-worker-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const worker = join(dir, "worker.cjs");
  writeFileSync(worker, 'if (process.argv[2]) process.send("ready");');
  await assert.rejects(spawnDetachedWorker(worker, []), /worker-start-failed/);
  await spawnDetachedWorker(worker, ["start"]);
});

test("a detached process has its own group and stays outside shutdown", async () => {
  const pid = await spawnDetached(process.execPath, [
    "-e",
    "setTimeout(()=>{},5000)",
  ]);
  try {
    assert.equal(ownedChildrenBusy(), false);
    assert.ok(process.kill(-pid, 0));
  } finally {
    process.kill(pid);
  }
  await assert.rejects(spawnDetached("/no/such/program", []));
});
