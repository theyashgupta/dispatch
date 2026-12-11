import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { prepareRunEnv } from "./run-env.js";

const model = "claude-sonnet-5-5";

void test("default config removes CLAUDE_CONFIG_DIR and pins the model", () => {
  const env: NodeJS.ProcessEnv = {
    CLAUDE_CONFIG_DIR: "/some/dir",
    CLAUDECODE: "1",
    PATH: "/bin",
  };
  assert.equal(prepareRunEnv(env, { model, defaultConfig: true }), undefined);
  assert.deepEqual(env, { PATH: "/bin", ANTHROPIC_MODEL: model });
});

void test("without default config the run needs an existing CLAUDE_CONFIG_DIR", () => {
  const unset: NodeJS.ProcessEnv = {};
  assert.match(
    prepareRunEnv(unset, { model, defaultConfig: false }) ?? "",
    /--default-config/,
  );
  assert.equal(unset.ANTHROPIC_MODEL, undefined);
  const missing: NodeJS.ProcessEnv = { CLAUDE_CONFIG_DIR: "/no/such/dir" };
  assert.ok(prepareRunEnv(missing, { model, defaultConfig: false }));
});

void test("an existing CLAUDE_CONFIG_DIR stays", () => {
  const env: NodeJS.ProcessEnv = { CLAUDE_CONFIG_DIR: os.tmpdir() };
  assert.equal(prepareRunEnv(env, { model, defaultConfig: false }), undefined);
  assert.equal(env.CLAUDE_CONFIG_DIR, os.tmpdir());
});

void test("a model alias is refused", () => {
  const env: NodeJS.ProcessEnv = {};
  assert.match(
    prepareRunEnv(env, { model: "sonnet", defaultConfig: true }) ?? "",
    /full claude model id/,
  );
});
