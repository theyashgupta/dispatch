import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "./fixtures.js";
import { writeFakeClaudeTui } from "./fake-claude-tui.js";

const env = isolateEnv();
const { spawnPiped } = await import("../shared/exec/index.js");
after(() => env.cleanup());

void test("the account dialogs ignore interrupts and Escape backs out one level at a time", async () => {
  const dir = fs.mkdtempSync(path.join(env.root, "owner-"));
  const file = path.join(dir, "scenario.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ byConfigDir: { team: { ownerDialog: {} } } }),
  );
  const child = spawnPiped(
    writeFakeClaudeTui(dir),
    ["--resume", "conversation"],
    {
      env: {
        FAKE_CLAUDE_SCENARIO: file,
        CLAUDE_CONFIG_DIR: path.join(dir, "team"),
      },
    },
  );
  let out = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    out += chunk.toString();
  });
  const expect = async (keys: string, text: string) => {
    out = "";
    if (keys) child.stdin?.write(keys);
    await waitFor(() => Promise.resolve(out.includes(text)), 3000, text);
    assert.ok(out.includes(text), out);
  };
  try {
    await expect("", "❯ Exit Claude Code");
    await expect("\x03\x03", "❯ Exit Claude Code");
    await expect("\x1b[B\x1b[B\r", "❯ Go Back");
    await expect("\x03\x03", "enter to confirm · esc to cancel");
    await expect("\x1b", "❯ Exit Claude Code");
    await expect("\x1b", "Resume this session with:");
  } finally {
    child.kill("SIGKILL");
  }
});
