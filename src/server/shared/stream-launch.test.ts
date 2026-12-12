import test from "node:test";
import assert from "node:assert/strict";
import { STREAM_ARGS, streamChildEnv } from "./stream-launch.js";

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
