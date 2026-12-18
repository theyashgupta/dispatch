import test from "node:test";
import assert from "node:assert/strict";
import { STREAM_ARGS, streamChildEnv } from "./claude-stream-launch.js";

test("the child env drops the server variables and adds the launch env", (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env.NODE_ENV = "production";
  process.env.DISPATCH_SECRET = "x";
  process.env.CLAUDE_CONFIG_DIR = "/server";
  process.env.KEEP_ME = "yes";
  const env = streamChildEnv({ CLAUDE_CONFIG_DIR: "/account" });
  assert.equal(env.NODE_ENV, undefined);
  assert.equal(env.DISPATCH_SECRET, undefined);
  assert.equal(env.KEEP_ME, "yes");
  assert.equal(env.CLAUDE_CONFIG_DIR, "/account");
});

test("the stream args ask for stream-json and the stdio permission tool", () => {
  assert.deepEqual(STREAM_ARGS.slice(-2), [
    "--permission-prompt-tool",
    "stdio",
  ]);
  assert.ok(STREAM_ARGS.includes("stream-json"));
});

test("stream arguments and child environment are exact", (t) => {
  const saved = process.env;
  t.after(() => {
    process.env = saved;
  });
  process.env = {
    PATH: "/bin",
    HOME: "/work",
    NODE_ENV: "test",
    TMUX: "x",
    TMUX_PANE: "x",
    CLAUDECODE: "1",
    CLAUDE_CODE_ENTRYPOINT: "x",
    CLAUDE_CONFIG_DIR: "/server",
    DISPATCH_SECRET: "x",
  };
  assert.deepEqual(streamChildEnv({ CLAUDE_CONFIG_DIR: "/account" }), {
    PATH: "/bin",
    HOME: "/work",
    CLAUDE_CONFIG_DIR: "/account",
  });
  assert.deepEqual(STREAM_ARGS, [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
  ]);
});
