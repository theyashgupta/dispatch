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
const OWNERS = ["ask", "stream", "review"];

/** True while a process with this pid exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const pids = (): number[] =>
  OWNERS.map((owner) =>
    Number(fs.readFileSync(path.join(dir, `${owner}.pid`), "utf8").trim()),
  );

let server: ReturnType<typeof spawnPiped> | undefined;
after(() => {
  server?.kill("SIGKILL");
  for (const owner of OWNERS) {
    const file = path.join(dir, `${owner}.pid`);
    const pid = fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8")) : 0;
    if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
  }
  env.cleanup();
});

void test("on SIGTERM the server exits under the limit and no claude child it started is alive", async () => {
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
    "the server stand-in started its children",
  );
  const children = pids();
  assert.ok(children.every(alive));

  const t0 = Date.now();
  const exited = once(stand, "exit");
  stand.kill("SIGTERM");
  const [code] = (await exited) as [number | null];
  assert.equal(code, 0);
  assert.ok(Date.now() - t0 < SHUTDOWN_LIMIT_MS + 1_000);
  assert.deepEqual(
    OWNERS.filter((_, i) => alive(children[i] ?? 0)),
    [],
    "these children outlived the server",
  );
});
