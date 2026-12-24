import assert from "node:assert/strict";
import test from "node:test";
import { parseTreeCommands } from "../../../shared/exec/index.js";
import {
  agentPresent,
  isRefusal,
  launchDecision,
  launchRefusalText,
} from "./launch-guard.js";

const pane = (rows: string) => parseTreeCommands("  10  1  zsh\n" + rows, 10);

void test("the active pane includes the root and nested jobs in any row order", () => {
  const commands = pane(
    "12 11 /bin/claude --resume x\n11 10 python pty-shim.py claude\n20 1 codex\nbad",
  );
  assert.deepEqual(commands, [
    "zsh",
    "python pty-shim.py claude",
    "/bin/claude --resume x",
  ]);
  assert.equal(agentPresent(commands), true);
  assert.equal(agentPresent(parseTreeCommands("10 1 /bin/codex", 10)), true);
});

void test("running, suspended and background agents block even when the shell regains the prompt", () => {
  for (const [command, prompt] of [
    ["claude", false],
    ["claude", true],
    ["claude -p text", true],
    ["/bin/node /bin/codex.js", true],
    ["node /bin/codex", true],
  ] as const) {
    assert.equal(
      launchDecision(false, pane("11 10 " + command), prompt),
      "agent-present",
    );
  }
});

void test("an empty shell after exit, unrelated jobs, another pane and failed reads allow a prompt", () => {
  for (const commands of [
    null,
    pane(""),
    pane(
      "11 10 python pty-shim.py claude\n12 10 node claude\n13 10 codex-helper\n14 10 node app.js codex\n20 1 zsh\n21 20 claude",
    ),
  ]) {
    assert.equal(launchDecision(false, commands, true), null);
    assert.equal(launchDecision(false, commands, false), "program-running");
  }
});

void test("pending takes priority over an agent and the foreground check", () => {
  assert.equal(launchDecision(true, ["claude"], false), "launch-pending");
  assert.equal(launchDecision(true, null, true), "launch-pending");
});

void test("launch refusals use the session label", () => {
  assert.equal(
    launchRefusalText("agent-present", "Codex"),
    "Codex is still in this terminal. Continue there, or exit it and press Run Codex again. If it is suspended at a shell prompt, type fg.",
  );
  assert.equal(
    launchRefusalText("launch-pending", "Claude"),
    "Claude is still starting in this terminal. Wait, then look at the terminal.",
  );
  assert.equal(
    launchRefusalText("program-running", "Codex"),
    "A program runs in this terminal. Exit it, then press Run Codex.",
  );
  assert.equal(
    launchRefusalText("busy", "Codex", true),
    "This card is paused. Press Resume loop, then press Run Codex.",
  );
  assert.equal(
    launchRefusalText("busy", "Claude"),
    "Dispatch cannot start it now. Wait, then try again.",
  );
});

void test("only the new terminal refusals override parked messages", () => {
  for (const reason of ["agent-present", "launch-pending", "program-running"])
    assert.equal(isRefusal(reason), true);
  for (const reason of ["busy", "paused", "legacy", "launched"])
    assert.equal(isRefusal(reason), false);
  assert.equal(
    launchRefusalText("launch-pending", " Codex "),
    "Codex is still starting in this terminal. Wait, then look at the terminal.",
  );
});
