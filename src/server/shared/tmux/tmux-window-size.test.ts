import test from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
process.env.TMUX_TMPDIR = env.root;
delete process.env.TMUX;
const tmux = await import("./tmux.js");
const { run } = await import("../exec/index.js");
const { resolveBinaryPath } = await import("../binary/index.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

const CLIENT_LABEL = `dspc-${process.pid}`;
const CLIENT_SERVER = ["-L", CLIENT_LABEL];
const raw = (args: string[]) =>
  run("tmux", [...tmux.TMUX_SERVER_ARGS, ...args]);
const windowSize = async (name: string) =>
  (
    await raw([
      "display",
      "-p",
      "-t",
      `=${name}:`,
      "#{window_width}x#{window_height}",
    ])
  ).stdout.trim();
const clientCount = async (name: string) =>
  (
    await raw(["list-clients", "-t", `=${name}`]).catch(() => ({ stdout: "" }))
  ).stdout
    .trim()
    .split("\n")
    .filter(Boolean).length;
const attachClient = (name: string, columns: string, rows: string) =>
  run("tmux", [
    ...CLIENT_SERVER,
    "new-session",
    "-d",
    "-x",
    columns,
    "-y",
    rows,
    "env",
    "-u",
    "TMUX",
    "tmux",
    ...tmux.TMUX_SERVER_ARGS,
    "attach",
    "-t",
    `=${name}`,
    ";",
    "set",
    "-g",
    "status",
    "off",
  ]);
const until = async (probe: () => Promise<boolean>) => {
  for (let i = 0; i < 50 && !(await probe()); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
};

void test(
  "a 40x20 client that attaches and detaches leaves the window at 200x50",
  { skip: !hasTmux },
  async () => {
    const name = `dsp-winsize-${process.pid}`;
    await tmux.newSession(name, env.root, ["sh", "-c", "sleep 30"]);
    try {
      const attach = ["env", "-u", "TMUX", "tmux", ...tmux.TMUX_SERVER_ARGS];
      await run("tmux", [
        ...CLIENT_SERVER,
        "new-session",
        "-d",
        "-x",
        "40",
        "-y",
        "20",
        ...attach,
        "attach",
        "-t",
        `=${name}`,
      ]);
      await until(async () => (await clientCount(name)) === 1);
      assert.equal(await clientCount(name), 1);

      await raw(["detach-client", "-s", `=${name}`]);
      await until(async () => (await clientCount(name)) === 0);

      assert.equal(await windowSize(name), "200x50");
    } finally {
      await run("tmux", ["-L", CLIENT_LABEL, "kill-server"]).catch(
        () => undefined,
      );
      await tmux.killSession(`=${name}`);
      await run("tmux", [...tmux.TMUX_SERVER_ARGS, "kill-server"]).catch(
        () => undefined,
      );
    }
  },
);

void test(
  "widenNarrowWindow restores 200x50 on a window a client already shrank",
  { skip: !hasTmux },
  async () => {
    const name = `dsp-winsize-heal-${process.pid}`;
    await tmux.newSession(name, env.root, ["sh", "-c", "sleep 30"]);
    try {
      await raw(["set-option", "-t", name, "window-size", "latest"]);
      await raw(["resize-window", "-t", `=${name}:`, "-x", "44", "-y", "46"]);
      assert.equal(await windowSize(name), "44x46");

      await tmux.widenNarrowWindow(name);

      assert.equal(await windowSize(name), "200x50");
      assert.equal(
        (
          await raw(["show-options", "-wv", "-t", `=${name}:`, "window-size"])
        ).stdout.trim(),
        "latest",
      );
    } finally {
      await tmux.killSession(`=${name}`);
      await run("tmux", [...tmux.TMUX_SERVER_ARGS, "kill-server"]).catch(
        () => undefined,
      );
    }
  },
);

void test(
  "the window follows a 100x30 client while attached and widens to 200x50 after it detaches",
  { skip: !hasTmux },
  async () => {
    const name = `dsp-winsize-follow-${process.pid}`;
    await tmux.newSession(name, env.root, ["sh", "-c", "sleep 30"]);
    try {
      await attachClient(name, "100", "30");
      await until(async () => (await windowSize(name)) === "100x30");
      assert.equal(await windowSize(name), "100x30");

      await tmux.widenNarrowWindow(name);
      assert.equal(await windowSize(name), "100x30");

      await raw(["detach-client", "-s", `=${name}`]);
      await until(async () => (await clientCount(name)) === 0);
      await until(async () => (await windowSize(name)) === "200x50");

      assert.equal(await windowSize(name), "200x50");
    } finally {
      await run("tmux", ["-L", CLIENT_LABEL, "kill-server"]).catch(
        () => undefined,
      );
      await tmux.killSession(`=${name}`);
      await run("tmux", [...tmux.TMUX_SERVER_ARGS, "kill-server"]).catch(
        () => undefined,
      );
    }
  },
);
