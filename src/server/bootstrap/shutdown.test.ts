import test, { after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";
import { spawnPiped } from "../shared/exec/index.js";
import { SHUTDOWN_LIMIT_MS } from "./shutdown.js";

const env = isolateEnv();
const dir = path.join(env.root, "pids");
fs.mkdirSync(dir);
const OWNERS = [
  "ask",
  "stream",
  "review",
  "ticket-generate",
  "group-title-generate",
  "meeting-draft",
  "linear-sync",
  "login",
];

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stubPids(): number[] {
  return fs
    .readdirSync(dir)
    .filter((f) => /^claude-\d+\.pid$/.test(f))
    .map((f) => Number(fs.readFileSync(path.join(dir, f), "utf8")));
}

const ownerPid = (owner: string): number =>
  Number(fs.readFileSync(path.join(dir, `${owner}.pid`), "utf8"));

let server: ReturnType<typeof spawnPiped> | undefined;
after(() => {
  server?.kill("SIGKILL");
  for (const pid of stubPids()) if (alive(pid)) process.kill(pid, "SIGKILL");
  env.cleanup();
});

void test("on SIGTERM the server stops each claude child of each owner under the limit and refuses late starts", async () => {
  const stand = spawnPiped(
    process.execPath,
    ["--import", "tsx", "src/server/test-support/shutdown-child.ts"],
    { env: { SHUTDOWN_CHILD_DIR: dir } },
  );
  server = stand;
  stand.stderr?.pipe(process.stderr);
  let out = "";
  stand.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  await waitFor(
    () => Promise.resolve(out.includes("ready")),
    30_000,
    "the server stand-in started a child of each owner",
  );
  const children = OWNERS.map(ownerPid);
  assert.deepEqual(
    OWNERS.filter((_, i) => !alive(children[i] ?? 0)),
    [],
    "these owners have no running child",
  );

  const exited = once(stand, "exit");
  stand.kill("SIGTERM");
  const [code] = (await exited) as [number | null];
  assert.equal(code, 0);
  assert.ok(
    Number(fs.readFileSync(path.join(dir, "stop-ms"), "utf8")) <
      SHUTDOWN_LIMIT_MS,
  );
  assert.deepEqual(
    OWNERS.filter((_, i) => alive(children[i] ?? 0)),
    [],
    "these children outlived the server",
  );
  const late = JSON.parse(
    fs.readFileSync(path.join(dir, "late.json"), "utf8"),
  ) as { before: number; after: number };
  assert.equal(late.after, late.before, "a late start spawned a child");
  assert.deepEqual(
    stubPids().filter(alive),
    [],
    "a stub child outlived the server",
  );
});

test("shutdown waits for the active Codex probe", async (t) => {
  const { CodexServer, CodexClient, lookupProvider } =
    await import("../modules/providers/index.js");
  const { stopChildren } = await import("./shutdown.js");
  const start = t.mock.method(CodexServer.prototype, "start", () =>
    Promise.resolve({ pid: 1234, socketPath: "fake" }),
  );
  const stop = t.mock.method(CodexServer.prototype, "stop", () =>
    Promise.resolve(),
  );
  t.mock.method(CodexClient.prototype, "connect", () => Promise.resolve());
  let started: () => void;
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });
  t.mock.method(CodexClient.prototype, "readAccount", () => {
    started();
    return new Promise<never>(() => {});
  });
  const provider = lookupProvider("codex");
  fs.writeFileSync(path.join(env.binDir, "codex"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  const result = provider.detect();
  await reading;
  await stopChildren();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal((await result).failure?.code, "shutdown");
  await provider.detect();
  assert.equal(start.mock.callCount(), 1);
});
