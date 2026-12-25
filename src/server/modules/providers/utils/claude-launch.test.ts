import test from "node:test";
import assert from "node:assert/strict";
import {
  messageCursor,
  resumeAt,
  buildClaudeLaunch,
  claudeResumeArgs,
} from "./claude-launch.js";

const base = {
  claudePath: "/bin/claude",
  claudeArgs: ["--dangerously-skip-permissions"],
  settingsPath: "/data/hook-settings.json",
};
const hooks = { port: 4700, token: "tok", cardId: "card-1" };

void test("Default account passes no CLAUDE_CONFIG_DIR in either branch", () => {
  assert.deepEqual(buildClaudeLaunch({ ...base, hooks }), {
    argv: [
      "/bin/claude",
      "--settings",
      "/data/hook-settings.json",
      "--dangerously-skip-permissions",
    ],
    env: {
      DISPATCH_HOOK_PORT: "4700",
      DISPATCH_HOOK_TOKEN: "tok",
      DISPATCH_CARD_ID: "card-1",
    },
  });
  assert.deepEqual(buildClaudeLaunch({ ...base, hooks: null }), {
    argv: ["/bin/claude", "--dangerously-skip-permissions"],
    env: {},
  });
});

void test("an added account passes exactly its config dir in both branches", () => {
  const dir = "/data/claude-accounts/11111111-1111-4111-8111-111111111111";
  const withHooks = buildClaudeLaunch({ ...base, hooks, configDir: dir });
  assert.equal(withHooks.env.CLAUDE_CONFIG_DIR, dir);
  assert.equal(withHooks.env.DISPATCH_HOOK_TOKEN, "tok");
  const noHooks = buildClaudeLaunch({ ...base, hooks: null, configDir: dir });
  assert.deepEqual(noHooks.env, { CLAUDE_CONFIG_DIR: dir });
  assert.deepEqual(noHooks.argv, [
    "/bin/claude",
    "--dangerously-skip-permissions",
  ]);
});

void test("resume args lead the argv, before the settings layer", () => {
  const launch = buildClaudeLaunch({
    ...base,
    hooks,
    leadingArgs: ["--resume", "sess-9"],
  });
  assert.deepEqual(launch.argv.slice(0, 5), [
    "/bin/claude",
    "--resume",
    "sess-9",
    "--settings",
    "/data/hook-settings.json",
  ]);
});

void test("account launches preserve model and effort after the resume and hook arguments", () => {
  const options = {
    ...base,
    configDir: "/account",
    claudeArgs: ["--model", "sonnet", "--effort", "high"],
  };
  assert.deepEqual(buildClaudeLaunch({ ...options, hooks: null }), {
    argv: ["/bin/claude", "--model", "sonnet", "--effort", "high"],
    env: { CLAUDE_CONFIG_DIR: "/account" },
  });
  const leadingArgs = ["--resume", "conv-1"];
  assert.deepEqual(
    buildClaudeLaunch({ ...options, hooks: null, leadingArgs }),
    {
      argv: [
        "/bin/claude",
        "--resume",
        "conv-1",
        "--model",
        "sonnet",
        "--effort",
        "high",
      ],
      env: { CLAUDE_CONFIG_DIR: "/account" },
    },
  );
  assert.deepEqual(buildClaudeLaunch({ ...options, hooks, leadingArgs }), {
    argv: [
      "/bin/claude",
      "--resume",
      "conv-1",
      "--settings",
      "/data/hook-settings.json",
      "--model",
      "sonnet",
      "--effort",
      "high",
    ],
    env: {
      CLAUDE_CONFIG_DIR: "/account",
      DISPATCH_CARD_ID: "card-1",
      DISPATCH_HOOK_TOKEN: "tok",
      DISPATCH_HOOK_PORT: "4700",
    },
  });
});

void test("resume prefers a session id and continues the last session only on request", () => {
  assert.deepEqual(claudeResumeArgs("conv-1", { continueLast: true }), [
    "--resume",
    "conv-1",
  ]);
  assert.deepEqual(claudeResumeArgs(undefined, { continueLast: true }), [
    "--continue",
  ]);
  assert.deepEqual(claudeResumeArgs(undefined), []);
});

test("a native assistant part is a cursor and a fallback is not", () => {
  assert.equal(messageCursor("entry:5:0"), undefined);
  assert.equal(messageCursor("msg:0"), "msg");
  assert.deepEqual(resumeAt(["cmd", "--resume", "id", "-p"], "msg"), [
    "cmd",
    "--resume",
    "id",
    "--resume-session-at",
    "msg",
    "-p",
  ]);
});

void test("a cursor without a resume session leaves the launch unchanged", () => {
  assert.deepEqual(resumeAt(["cmd", "-p"], "msg"), ["cmd", "-p"]);
});
