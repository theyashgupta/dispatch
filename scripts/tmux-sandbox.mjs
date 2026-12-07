import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SUN_PATH_MAX = 104;

let socketPath;

/**
 * Point every tmux client and child of this process at one private tmux server, and return its socket path.
 *
 * @remarks A tmux client with no `-L`/`-S` takes its server from `$TMUX` before `TMUX_TMPDIR`, so
 * inside a Dispatch session a bare call reaches the live default server. Deleting `TMUX` and
 * setting a fresh `TMUX_TMPDIR` in `process.env` covers spawned children too.
 */
export function isolateTmux() {
  if (socketPath) return socketPath;
  delete process.env.TMUX;
  delete process.env.TMUX_PANE;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "dsp-tmux-")));
  const candidate = join(dir, `tmux-${process.getuid()}`, "default");
  if (Buffer.byteLength(candidate) >= SUN_PATH_MAX) {
    throw new Error(
      `tmux socket path ${candidate} exceeds ${SUN_PATH_MAX - 1} bytes; set a shorter TMPDIR`,
    );
  }
  process.env.TMUX_TMPDIR = dir;
  socketPath = candidate;
  process.on("exit", () => {
    spawnSync("tmux", ["-S", candidate, "kill-server"], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
  });
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    process.once(signal, () => {
      if (process.listenerCount(signal) === 0) process.exit(code);
    });
  }
  return socketPath;
}
