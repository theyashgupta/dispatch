import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BUILTIN_COMMANDS,
  type CommandItem,
} from "../../../../shared/chat-commands.js";
import { chatCommands } from "./claude-commands.js";

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

function temp(): { home: string; cwd: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-commands-"));
  roots.push(root);
  return { home: path.join(root, "home"), cwd: path.join(root, "cwd") };
}

function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const scanned = (items: CommandItem[]) => items.slice(BUILTIN_COMMANDS.length);

void test("a missing folder gives the built-in commands only", async () => {
  const { home, cwd } = temp();
  assert.deepEqual(await chatCommands(cwd, home), [...BUILTIN_COMMANDS]);
});

void test("commands and skills of the user and the project are listed with their descriptions", async () => {
  const { home, cwd } = temp();
  put(
    path.join(home, ".claude/commands/pr.md"),
    "---\ndescription: Open a pull request\nother: x\n---\nBody line\n",
  );
  put(
    path.join(cwd, ".claude/skills/grill/SKILL.md"),
    '---\nname: grill\ndescription: "Ask questions"\n---\nBody\n',
  );
  put(path.join(cwd, ".claude/commands/plain.md"), "\n\nFirst body line\nmore");
  const items = await chatCommands(cwd, home);
  assert.deepEqual(items.slice(0, BUILTIN_COMMANDS.length), [
    ...BUILTIN_COMMANDS,
  ]);
  assert.deepEqual(scanned(items), [
    {
      name: "grill",
      description: "Ask questions",
      source: "skill",
      run: "send",
    },
    {
      name: "plain",
      description: "First body line",
      source: "file",
      run: "send",
    },
    {
      name: "pr",
      description: "Open a pull request",
      source: "file",
      run: "send",
    },
  ]);
});

void test("a fallback description is cut to 100 characters", async () => {
  const { home, cwd } = temp();
  put(path.join(home, ".claude/commands/long.md"), "x".repeat(300));
  const [item] = scanned(await chatCommands(cwd, home)) as {
    description: string;
  }[];
  assert.equal(item?.description.length, 100);
});

void test("a skill with user-invocable false and a built-in name are skipped", async () => {
  const { home, cwd } = temp();
  put(
    path.join(home, ".claude/skills/hidden/SKILL.md"),
    "---\nuser-invocable: false\ndescription: no\n---\n",
  );
  put(path.join(home, ".claude/commands/clear.md"), "Mine");
  assert.deepEqual(await chatCommands(cwd, home), [...BUILTIN_COMMANDS]);
});

void test("the project wins over the user for the same name", async () => {
  const { home, cwd } = temp();
  put(path.join(home, ".claude/commands/pr.md"), "---\ndescription: user\n---");
  put(
    path.join(cwd, ".claude/commands/pr.md"),
    "---\ndescription: project\n---",
  );
  const items = scanned(await chatCommands(cwd, home)) as {
    description: string;
  }[];
  assert.deepEqual(
    items.map((i) => i.description),
    ["project"],
  );
});

void test("a tmux card leaves out the commands that open an overlay", async () => {
  const { home, cwd } = temp();
  const names = (items: CommandItem[]) => items.map((c) => c.name);
  const tmux = names(await chatCommands(cwd, home, "tmux"));
  const stream = names(await chatCommands(cwd, home, "stream"));
  for (const name of ["context", "usage", "cost"]) {
    assert.ok(!tmux.includes(name));
    assert.ok(stream.includes(name));
  }
  assert.ok(tmux.includes("clear"));
});

void test("a linked command file, a linked skill folder and an oversized file are skipped or cut", async () => {
  const { home, cwd } = temp();
  const outside = path.join(home, "outside.md");
  put(outside, "---\ndescription: Secret\n---\n");
  fs.mkdirSync(path.join(cwd, ".claude/commands"), { recursive: true });
  fs.symlinkSync(outside, path.join(cwd, ".claude/commands/linked.md"));
  put(path.join(home, "real-skill/SKILL.md"), "---\ndescription: Real\n---\n");
  fs.mkdirSync(path.join(cwd, ".claude/skills"), { recursive: true });
  fs.symlinkSync(
    path.join(home, "real-skill"),
    path.join(cwd, ".claude/skills/linkedskill"),
  );
  put(
    path.join(cwd, ".claude/commands/big.md"),
    `${"a".repeat(8192)}\ndescription: late\n`,
  );
  const items = scanned(await chatCommands(cwd, home));
  assert.deepEqual(
    items.map((i) => i.name),
    ["big"],
  );
  assert.equal(items[0]?.description.includes("late"), false);
});
