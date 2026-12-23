import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { after, afterEach } from "node:test";
import { promisify } from "node:util";
import type { IsolatedEnv } from "./fixtures.js";

const childProcess = process.getBuiltinModule("child_process");

/** Install before importing the exec adapter, which captures a promisified execFile. */
export function installReviewProcessGuard(
  env: IsolatedEnv,
  cleanup: () => void | Promise<void>,
) {
  const violations: string[] = [];
  const binary = path.join(env.binDir, "tmux");
  const fakeStream = path.join(env.binDir, "fake-claude-stream.mjs");
  const children = new Map<
    number,
    InstanceType<typeof childProcess.ChildProcess>
  >();
  const defaultMessage = "no server running on /tmp/fake-review";
  let contents: string | undefined;

  function answerTmux(message = defaultMessage) {
    const quoted = message.replaceAll("'", "'\\''");
    contents = `#!/bin/sh\nprintf '%s\\n' '${quoted}' >&2\nexit 1\n`;
    fs.writeFileSync(binary, contents, { mode: 0o755 });
  }
  answerTmux();

  function missingTmux() {
    fs.unlinkSync(binary);
    contents = undefined;
  }

  function refuse(reason: string): never {
    violations.push(reason);
    throw new Error(reason);
  }

  const originalKill = process.kill.bind(process);
  const guardedKill: typeof process.kill = (pid, signal) => {
    if (signal === 0) return originalKill(pid, 0);
    return refuse("Blocked process.kill");
  };
  process.kill = guardedKill;

  function checkCommand(args: unknown[], shell: boolean) {
    const [command, second, third] = args;
    if (typeof command !== "string") return;
    const options = (Array.isArray(second) ? third : second) as
      | { env?: NodeJS.ProcessEnv; shell?: boolean | string }
      | undefined;
    const name = path.basename(command);
    const viaShell =
      shell || options?.shell || /^(?:ba|z|da|k)?sh$|^env$/.test(name);
    const argv: unknown[] = Array.isArray(second) ? second : [];
    if (viaShell && /\btmux\b/.test([command, ...argv].join(" ")))
      refuse("Blocked tmux outside the stub");
    if (name !== "tmux") return;
    const search = (options?.env ?? process.env).PATH;
    if (
      command !== binary &&
      (command !== "tmux" || search?.split(path.delimiter)[0] !== env.binDir)
    )
      refuse("Blocked tmux outside the stub");

    const stub = fs.lstatSync(binary, { throwIfNoEntry: false });
    if (
      contents === undefined
        ? stub !== undefined
        : !stub?.isFile() || fs.readFileSync(binary, "utf8") !== contents
    )
      refuse("Blocked tmux outside the stub");
    args[0] = binary;
  }

  function wrap<F extends (...args: never[]) => unknown>(
    fn: F,
    shell = false,
  ): F {
    return new Proxy(fn.bind(childProcess) as F, {
      apply(target, receiver, args) {
        checkCommand(args, shell);
        const child: unknown = Reflect.apply(target, receiver, args);
        if (
          child instanceof childProcess.ChildProcess &&
          child.pid !== undefined &&
          args[0] === process.execPath &&
          Array.isArray(args[1]) &&
          args[1][0] === fakeStream
        ) {
          const pid = child.pid;
          children.set(pid, child);
          child.once("exit", () => children.delete(pid));
        }
        return child;
      },
    });
  }

  for (const key of ["execFile", "exec"] as const) {
    const original = childProcess[key];
    const wrapped = wrap(original, key === "exec");
    Object.defineProperty(wrapped, promisify.custom, {
      value: wrap(promisify(original), key === "exec"),
    });
    Object.assign(childProcess, { [key]: wrapped });
  }
  childProcess.spawn = wrap(childProcess.spawn);
  childProcess.spawnSync = wrap(childProcess.spawnSync);
  childProcess.execFileSync = wrap(childProcess.execFileSync);
  childProcess.execSync = wrap(childProcess.execSync, true);

  function guardChildSpawn() {
    type SpawnRequest = { file: string; args: string[] };
    const prototype = childProcess.ChildProcess
      .prototype as typeof childProcess.ChildProcess.prototype & {
      spawn: (options: SpawnRequest) => number;
    };
    const spawn = prototype.spawn;
    prototype.spawn = function (options) {
      const args = [options.file, options.args];
      checkCommand(args, false);
      if (options.file !== args[0]) refuse("Blocked unverified tmux lookup");
      return spawn.call(this, options);
    };
  }
  guardChildSpawn();
  syncBuiltinESMExports();

  const guardedSpawn = childProcess.spawn;
  const guardedExecFile = childProcess.execFile;
  function verify() {
    assert.deepEqual(
      violations,
      [],
      "Unexpected process operation in a review test",
    );
  }
  afterEach(verify);
  after(async () => {
    try {
      await cleanup();
    } finally {
      verify();
    }
  });

  return {
    answerTmux,
    missingTmux,
    killFakeStream(pid: number) {
      const child = children.get(pid);
      assert.ok(child, "Expected a live fake Claude stream child");
      child.kill("SIGKILL");
    },
    selfCheck(this: void) {
      verify();
      assert.ok(process.kill === guardedKill);
      assert.equal(childProcess.spawn, guardedSpawn);
      assert.equal(childProcess.execFile, guardedExecFile);
      assert.throws(
        () => process.kill(Number.MAX_SAFE_INTEGER, "SIGTERM"),
        /Blocked process.kill/,
      );
      assert.throws(
        () => process.kill(-Number.MAX_SAFE_INTEGER, "SIGKILL"),
        /Blocked process.kill/,
      );
      assert.throws(
        () => childProcess.spawn(path.join(env.root, "absent", "tmux")),
        /Blocked tmux/,
      );
      const bypass = { env: { PATH: path.join(env.root, "absent") } };
      assert.throws(
        () => promisify(childProcess.execFile)("tmux", [], bypass),
        /Blocked tmux/,
      );
      assert.deepEqual(violations, [
        "Blocked process.kill",
        "Blocked process.kill",
        "Blocked tmux outside the stub",
        "Blocked tmux outside the stub",
      ]);
      violations.length = 0;
    },
  };
}
