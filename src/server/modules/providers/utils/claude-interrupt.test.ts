import assert from "node:assert/strict";
import test from "node:test";
import { claudeTurnWork, readInterruptPane } from "./claude-interrupt.js";

const user = (uuid: string, content: unknown, extra = {}): string =>
  JSON.stringify({ type: "user", uuid, message: { content }, ...extra });
const assistant = (uuid: string, content: unknown[], extra = {}): string =>
  JSON.stringify({ type: "assistant", uuid, message: { content }, ...extra });
const marker = (uuid: string, text = "[Request interrupted by user]"): string =>
  user(uuid, [{ type: "text", text }]);

test("no line after the user line is no work", () => {
  assert.deepEqual(claudeTurnWork([user("u1", "hello")]), {
    worked: false,
    userId: "u1",
    userText: "hello",
  });
});

test("a marker after the user line is no work", () => {
  assert.equal(
    claudeTurnWork([user("u1", "hello"), marker("m1")]).worked,
    false,
  );
  assert.equal(
    claudeTurnWork([
      user("u1", "hello"),
      marker("m1", "[Request interrupted by user for tool use]"),
    ]).userId,
    "u1",
  );
});

test("thinking only is no work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "thinking", thinking: "hmm" }]),
    marker("m1"),
  ];
  assert.equal(claudeTurnWork(lines).worked, false);
});

test("assistant text is work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "text", text: "Hi" }]),
  ];
  assert.equal(claudeTurnWork(lines).worked, true);
});

test("an empty assistant text is no work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "text", text: "  " }]),
  ];
  assert.equal(claudeTurnWork(lines).worked, false);
});

test("a tool call is work, and its result is not a user line", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "tool_use", id: "t1", name: "Bash", input: {} }]),
    user("u2", [{ type: "tool_result", tool_use_id: "t1", content: "ok" }]),
    marker("m1"),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: true,
    userId: "u1",
    userText: "hello",
  });
});

test("only the work after the last user line counts", () => {
  const lines = [
    user("u1", "first"),
    assistant("a1", [{ type: "text", text: "done" }]),
    user("u2", "second"),
    marker("m1"),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: false,
    userId: "u2",
    userText: "second",
  });
});

test("meta, sidechain and notification lines are not user lines and not work", () => {
  const lines = [
    user("u1", "hello"),
    user("u2", "ctx", { isMeta: true }),
    user("u3", "note", { origin: { kind: "task-notification" } }),
    assistant("a1", [{ type: "text", text: "sub" }], { isSidechain: true }),
    assistant("a2", [{ type: "text", text: "meta" }], { isMeta: true }),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: false,
    userId: "u1",
    userText: "hello",
  });
});

test("an attachment message gives its text blocks only", () => {
  const lines = [
    user("u1", [
      { type: "text", text: "look" },
      { type: "image", source: { type: "base64", data: "AAAA" } },
    ]),
  ];
  assert.equal(claudeTurnWork(lines).userText, "look");
});

test("bad lines and an empty transcript give no user line", () => {
  assert.deepEqual(claudeTurnWork(["", "not json"]), {
    worked: false,
    userId: null,
    userText: "",
  });
});

for (const text of [
  "!echo '界'",
  "/help",
  "# heading",
  '│ "hi" ┐',
  "one\n\n───\n  two",
]) {
  test(`the stopped box preserves ${JSON.stringify(text)}`, () => {
    const pane =
      "──────\n❯\u00a0" + text.replaceAll("\n", "\n  ") + "\n──────\n  mode";
    assert.equal(readInterruptPane(pane).text, text);
  });
}

test("empty boxes and queued message hints give no draft", () => {
  for (const hint of ["", "Press up to edit queued messages"]) {
    assert.equal(readInterruptPane(`───\n❯ ${hint}\n───`).text, null);
  }
});

test("busy text above the ruled input or in the draft is not an interrupt control", () => {
  const pane =
    "esc to interrupt\n──────\n❯ esc to interrupt\n──────\n  │  ░░░░░░░░░░  warming up";
  assert.equal(readInterruptPane(pane).busy, false);
});

test("a terminal prompt above an unruled busy footer still accepts Escape", () => {
  assert.equal(readInterruptPane("❯ \n  esc to interrupt").busy, true);
});

test("a blank row separates the interrupted tool from the input border", () => {
  const pane =
    "⏺ Bash(sleep 20)\n  ⎿ \u00a0Interrupted · What should Claude do instead?\n\n──────\n❯\u00a0\n──────";
  assert.deepEqual(readInterruptPane(pane), {
    text: null,
    busy: false,
    interrupted: true,
  });
});

test("a Rewind selection is not an input box", () => {
  const pane =
    "──────\n  Rewind\n\n  ❯ (current)\n\n  ↑/↓ to navigate · enter to continue · esc to cancel";
  assert.equal(readInterruptPane(pane).text, null);
});

test("menu pointers are not terminal drafts", () => {
  for (const row of ["❯ 1. Allow", "❯ Deny"]) {
    assert.equal(readInterruptPane(row + "\n  2. Cancel").text, null);
  }
});

test("a mode glyph replaces the normal prompt, even after an older user line", () => {
  for (const glyph of ["!", "#", "&"]) {
    const pane = `❯ old\n──────\n${glyph}\u00a0echo hi\n──────`;
    assert.equal(readInterruptPane(pane).text, glyph + "echo hi");
    assert.equal(readInterruptPane(pane.replace("echo hi", "")).text, null);
  }
});

for (const [name, rows, expected] of [
  ["word wrap", "please run\n  tests now", "please run tests now"],
  ["full word", "abcdefghijk\n  lmnop", "abcdefghijklmnop"],
  ["hard break", "hello\n  world", "hello\nworld"],
  ["blank row", "please run\n\n  tests now", "please run\n\ntests now"],
  ["wide cells", "界界界界\n  next", "界界界界 next"],
  [
    "internal rule",
    "please run\n  ───\n  tests now",
    "please run\n───\ntests now",
  ],
]) {
  test(`a stopped terminal draft preserves ${name}`, () => {
    const rule = "─".repeat(13);
    assert.equal(
      readInterruptPane(`${rule}\n❯ ${rows}\n${rule}`).text,
      expected,
    );
  });
}

test("only images of the last real user line can match a stopped upload", () => {
  const image = user("photo", [
    { type: "image", source: { type: "base64", data: "AAAA" } },
  ]);
  assert.deepEqual(claudeTurnWork([image, marker("stop")]).userImages, [
    "AAAA",
  ]);
  assert.equal(
    claudeTurnWork([image, user("new", "hello")]).userImages,
    undefined,
  );
});
