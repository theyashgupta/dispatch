import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
after(() => env.cleanup());
const { sendKeys, sendLiteral, pasteText, pasteBuffer, sweepCodexViews } =
  await import("./tmux.js");

void test("Codex views refuse all input before even loading a buffer", async () => {
  for (const target of ["dsp-codex-view-one", "=dsp-codex-view-one:0.0"]) {
    await assert.rejects(sendKeys(target, ["Enter"]), /Codex/);
    await assert.rejects(sendLiteral(target, "y"), /Codex/);
    await assert.rejects(pasteText(target, "y"), /Codex/);
    await assert.rejects(pasteBuffer("buffer", target), /Codex/);
  }
  assert.equal(existsSync(join(fake.state, "calls.log")), false);
  await sendKeys("=dsp-one:", ["Enter"]);
  assert.match(
    readFileSync(join(fake.state, "calls.log"), "utf8"),
    /send-keys/,
  );
});

void test("restart sweeps only the reserved views", async () => {
  fake.reset();
  await sweepCodexViews(new Set(["dsp-codex-view-one", "dsp-one"]));
  assert.equal(
    readFileSync(join(fake.state, "calls.log"), "utf8"),
    "kill-session\t-t\t=dsp-codex-view-one\n",
  );
});
