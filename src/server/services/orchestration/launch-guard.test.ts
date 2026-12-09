import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { awaitShellPrompt, steps } = await import("./steps.js");
type SagaContext = Parameters<(typeof steps)[number]["run"]>[0];
await store.load();

const calls = () =>
  fs.readFileSync(path.join(fake.state, "calls.log"), "utf8").split("\n");

void test("a shell that owns the terminal while its rc still runs is not ready for the launch line", async () => {
  fake.reset({ "at-prompt": "", cooked: "" });
  await assert.rejects(awaitShellPrompt("dsp-guard", 1_200), {
    name: "StartStepError",
  });
  assert.ok(!calls().some((c) => c.startsWith("send-keys")));

  fake.reset({ "at-prompt": "" });
  await awaitShellPrompt("dsp-guard", 3_000);
});

void test("the kickoff is not typed when the pane does not show the Claude Code input prompt", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "guard", "");
  const ctx = {
    card,
    sessionName: "guard",
    extraDirection: "",
    warnings: [],
  } as unknown as SagaContext;
  const kickoff = steps.find((s) => s.name === "sending kickoff");
  assert.ok(kickoff);

  fake.reset({ pane: "Enter passphrase for PKCS#11:\n" });
  await assert.rejects(kickoff.run(ctx), {
    name: "StartStepError",
    message: /sending kickoff/,
  });
  fake.reset({ pane: "> \n? for shortcuts\n", "at-prompt": "" });
  await assert.rejects(kickoff.run(ctx), { name: "StartStepError" });
  assert.ok(
    !calls().some(
      (c) => c.startsWith("paste-buffer") || c.startsWith("send-keys"),
    ),
  );
});
