import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { install, refusal } from "./spawn-guard.js";

const deps = {
  cwd: "/work",
  tmpdir: "/tmp",
  repo: "/repo",
  exists: (file: string) => !file.startsWith("/missing/"),
  realpath(file: string) {
    if (file === "/repo/link/claude") return "/bin/claude";
    return resolve(file).replace(/^\/tmp\b/, "/private/tmp");
  },
};
const env = { PATH: "/missing:/bin:/tmp", TMUX_TMPDIR: "/tmp" };

function message(name: string) {
  return `Refused in a card session: this test starts the real ${name}. CI of the pull request runs it. Rule: docs/standards/card-checks.md, Test safety.`;
}

test("only the exact tmux version probe bypasses a real command", () => {
  assert.equal(refusal("git", [], env, deps), null);
  assert.equal(refusal("tmux", ["-V"], env, deps), null);
  for (const args of [
    ["-L", "test"],
    ["-S", "/tmp/socket"],
    ["-V", "ls"],
  ]) {
    assert.equal(refusal("tmux", args, env, deps), message("tmux"));
  }
  assert.equal(refusal("/bin/claude", ["-V"], env, deps), message("claude"));
  assert.equal(refusal("./codex", [], env, deps), message("codex"));
});

test("resolve the first match on the spawn PATH and follow links", () => {
  for (const PATH of ["/missing", "/tmp:/bin", "../repo/bin"]) {
    assert.equal(refusal("codex", [], { PATH }, deps), null);
  }
  for (const file of [
    "/repo/link/claude",
    "/repo/pkg/node_modules/.bin/claude",
    "/repo-other/claude",
    "/private/tmp2/claude",
  ]) {
    assert.equal(refusal(file, [], env, deps), message("claude"));
  }
});

test("all three hooks throw before calling the original", () => {
  const calls: unknown[][] = [];
  function original(...args: unknown[]) {
    return calls.push(args);
  }
  const prototype = { spawn: original };
  const fake = {
    ChildProcess: { prototype },
    spawnSync: original,
    execFileSync: original,
  };
  install(fake, deps);
  assert.throws(
    () =>
      prototype.spawn({
        file: "tmux",
        args: ["custom", "-L", "test"],
        envPairs: ["PATH=/bin"],
      }),
    new Error(message("tmux")),
  );
  assert.throws(
    () => fake.spawnSync("claude", { env }),
    new Error(message("claude")),
  );
  assert.throws(
    () => fake.execFileSync("codex", [], { env }),
    new Error(message("codex")),
  );
  assert.equal(calls.length, 0);
  prototype.spawn({ file: "/bin/tmux", args: ["tmux", "-V"] });
  fake.spawnSync("./claude", { cwd: "/repo" });
  fake.execFileSync("codex", [], { env: { PATH: "/tmp" } });
  assert.deepEqual(calls, [
    [{ file: "/bin/tmux", args: ["tmux", "-V"] }],
    ["./claude", { cwd: "/repo" }],
    ["codex", [], { env: { PATH: "/tmp" } }],
  ]);
});
