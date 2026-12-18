import test from "node:test";
import assert from "node:assert/strict";
import {
  accountDefaultModelArgs,
  groupLaunchArgs,
  launchModelOf,
  modelChoiceArgs,
} from "./claude-model-args.js";

void test("the account default model sends only the effort and drops both flags from Settings", () => {
  assert.deepEqual(
    accountDefaultModelArgs({
      effort: "low",
      claudeArgs: ["--model", "sonnet", "--effort=max", "--verbose"],
    }),
    { leadingArgs: ["--effort", "low"], claudeArgs: ["--verbose"] },
  );
});

void test("a null loop model leaves the configured arguments and adds nothing", () => {
  const claudeArgs = ["--model", "sonnet", "--verbose"];
  assert.deepEqual(groupLaunchArgs({ loopModel: null, claudeArgs }), {
    leadingArgs: [],
    claudeArgs,
  });
});

void test("a loop model adds model and effort and removes both flags from Settings in every form", () => {
  const out = groupLaunchArgs({
    loopModel: "claude-sonnet-5-5:max",
    claudeArgs: [
      "--dangerously-skip-permissions",
      "--model",
      "opus",
      "--effort=low",
      "--verbose",
      "--effort",
      "high",
    ],
  });
  assert.deepEqual(out.leadingArgs, [
    "--model",
    "claude-sonnet-5-5",
    "--effort",
    "max",
  ]);
  assert.deepEqual(out.claudeArgs, [
    "--dangerously-skip-permissions",
    "--verbose",
  ]);
});

void test("a model choice replaces only the flags it sets, in Settings and in the policy", () => {
  const args = {
    leadingArgs: [
      "--model",
      "claude-opus-5-5",
      "--effort",
      "max",
      "--resume",
      "r1",
    ],
    claudeArgs: ["--model=opus", "--effort", "low", "--verbose"],
  };
  assert.deepEqual(modelChoiceArgs(args, { model: "claude-sonnet-5-5" }), {
    leadingArgs: [
      "--effort",
      "max",
      "--resume",
      "r1",
      "--model",
      "claude-sonnet-5-5",
    ],
    claudeArgs: ["--effort", "low", "--verbose"],
  });
  assert.deepEqual(
    modelChoiceArgs(args, { model: "claude-sonnet-5-5", effort: "high" }),
    {
      leadingArgs: [
        "--resume",
        "r1",
        "--model",
        "claude-sonnet-5-5",
        "--effort",
        "high",
      ],
      claudeArgs: ["--verbose"],
    },
  );
  assert.deepEqual(modelChoiceArgs(args, { effort: "xhigh" }).claudeArgs, [
    "--model=opus",
    "--verbose",
  ]);
  assert.equal(modelChoiceArgs(args, undefined), args);
  assert.equal(modelChoiceArgs(args, {}), args);
});

void test("the launch model reads the last --model and --effort in both flag forms", () => {
  assert.deepEqual(
    launchModelOf([
      "claude",
      "--model",
      "claude-opus-5-5",
      "--verbose",
      "--model=claude-sonnet-5-5",
      "--effort",
      "max",
    ]),
    { model: "claude-sonnet-5-5", effort: "max" },
  );
  assert.deepEqual(launchModelOf(["claude", "--effort=low"]), {
    effort: "low",
  });
  assert.deepEqual(launchModelOf(["claude", "--model"]), {});
});
