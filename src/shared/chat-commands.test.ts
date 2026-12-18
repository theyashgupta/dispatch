import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILTIN_COMMANDS,
  commandMenu,
  parseCommand,
  resolveCommand,
  type CommandItem,
} from "./chat-commands.js";

const skill: CommandItem = {
  name: "pr",
  description: "Ship the branch",
  source: "file",
  run: "send",
};
const items = [...BUILTIN_COMMANDS, skill];

test("parseCommand reads a name and the arguments only at the start of the text", () => {
  assert.deepEqual(parseCommand("/model fable"), {
    name: "model",
    args: "fable",
  });
  assert.deepEqual(parseCommand("  /clear"), { name: "clear", args: "" });
  assert.deepEqual(parseCommand("/codex:rescue fix it\nnow"), {
    name: "codex:rescue",
    args: "fix it\nnow",
  });
  assert.equal(parseCommand("please /clear"), null);
  assert.equal(parseCommand("hello"), null);
  assert.equal(parseCommand("/"), null);
  assert.equal(parseCommand("// a comment"), null);
});

test("resolveCommand runs a known command and keeps the arguments", () => {
  assert.deepEqual(resolveCommand("/pr fix the title", items), {
    kind: "run",
    item: skill,
    args: "fix the title",
  });
  const clear = resolveCommand("/clear", items);
  assert.equal(clear.kind, "run");
});

test("resolveCommand refuses an unknown or a terminal-only command", () => {
  for (const text of [
    "/login",
    "/permissions",
    "/nosuch",
    "/resume",
    "/btw hi",
  ]) {
    assert.equal(resolveCommand(text, items).kind, "unsupported", text);
  }
});

test("resolveCommand treats a command in the middle of a text as plain text", () => {
  assert.deepEqual(resolveCommand("run /clear later", items), {
    kind: "plain",
  });
});

test("the built-in list holds the chat commands and no terminal-only command", () => {
  const names = BUILTIN_COMMANDS.map((c) => c.name);
  for (const name of [
    "clear",
    "compact",
    "model",
    "effort",
    "context",
    "usage",
    "cost",
    "rename",
  ]) {
    assert.ok(names.includes(name), name);
  }
  for (const name of [
    "login",
    "logout",
    "config",
    "permissions",
    "exit",
    "vim",
    "resume",
  ]) {
    assert.ok(!names.includes(name), name);
  }
});

test("commandMenu filters by the typed prefix and keeps the built-ins first", () => {
  assert.deepEqual(
    commandMenu("/c", items)?.map((c) => c.name),
    ["clear", "compact", "context", "cost"],
  );
  assert.deepEqual(
    commandMenu("/p", items)?.map((c) => c.name),
    ["pr"],
  );
  assert.equal(commandMenu("/model fable", items), null);
  assert.equal(commandMenu("hi", items), null);
  assert.equal(commandMenu("/", items)?.length, items.length);
});
