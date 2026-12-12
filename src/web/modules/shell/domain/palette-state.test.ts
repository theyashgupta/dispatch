import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INITIAL_PALETTE,
  paletteCopy,
  paletteReducer,
  rowAt,
} from "./palette-state.js";

test("the Chats group has its own placeholder and no-result text", () => {
  assert.deepEqual(paletteCopy("Chats"), {
    label: "Search chats",
    placeholder: "Search chats",
    empty: "No chat has that title",
  });
});

test("outside the Chats group the palette keeps the command and ticket copy", () => {
  for (const group of [null, "Boards"]) {
    assert.deepEqual(paletteCopy(group), {
      label: "Search commands and tickets",
      placeholder: "Type a command or a ticket",
      empty: "No matching commands or tickets",
    });
  }
});

test("opening in the Chats group keeps the group across a query", () => {
  const scoped = paletteReducer(INITIAL_PALETTE, {
    type: "open-group",
    group: "Chats",
  });
  assert.equal(
    paletteReducer(scoped, { type: "query", query: "login" }).group,
    "Chats",
  );
});

test("a query change resets the highlight to the first row", () => {
  const moved = { ...INITIAL_PALETTE, query: "in", highlight: 3 };
  assert.deepEqual(paletteReducer(moved, { type: "query", query: "inb" }), {
    query: "inb",
    highlight: 0,
    promptId: null,
    group: null,
  });
});

const PROMPT = "create-board";
const prompting = paletteReducer(
  { ...INITIAL_PALETTE, query: "cre", highlight: 2 },
  { type: "enter-prompt", commandId: PROMPT },
);

test("entering a prompt clears the query and the highlight and keeps the prompt id", () => {
  assert.deepEqual(prompting, {
    query: "",
    highlight: 0,
    promptId: PROMPT,
    group: null,
  });
});

test("typing in prompt mode keeps the prompt id", () => {
  assert.deepEqual(
    paletteReducer(prompting, { type: "query", query: "Payments" }),
    { query: "Payments", highlight: 0, promptId: PROMPT, group: null },
  );
});

test("leaving a prompt returns to an empty command list", () => {
  const typed = paletteReducer(prompting, { type: "query", query: "Pay" });
  assert.deepEqual(
    paletteReducer(typed, { type: "leave-prompt" }),
    INITIAL_PALETTE,
  );
  assert.deepEqual(
    paletteReducer(INITIAL_PALETTE, { type: "leave-prompt" }),
    INITIAL_PALETTE,
  );
});

test("a move in prompt mode keeps the prompt and the query", () => {
  const typed = paletteReducer(prompting, { type: "query", query: "Pay" });
  assert.deepEqual(
    paletteReducer(typed, { type: "move", delta: 1, count: 1 }),
    typed,
  );
});

test("moves clamp to the rendered rows at both ends", () => {
  const down = paletteReducer(INITIAL_PALETTE, {
    type: "move",
    delta: 5,
    count: 3,
  });
  assert.equal(down.highlight, 2);
  const up = paletteReducer(down, { type: "move", delta: -9, count: 3 });
  assert.equal(up.highlight, 0);
  assert.equal(
    paletteReducer(INITIAL_PALETTE, { type: "move", delta: 1, count: 0 })
      .highlight,
    0,
  );
});

test("results follow the commands in one index space", () => {
  const commands = ["go", "new"];
  const results = ["LOCAL-1", "LOCAL-2"];
  assert.deepEqual(rowAt(commands, results, 1), {
    kind: "command",
    command: "new",
  });
  assert.deepEqual(rowAt(commands, results, 2), {
    kind: "card",
    result: "LOCAL-1",
  });
  assert.equal(rowAt(commands, results, 4), null);
});

const inBoards = paletteReducer(INITIAL_PALETTE, {
  type: "open-group",
  group: "Boards",
});

test("opening in a group sets the group with an empty query and the first row highlighted", () => {
  assert.deepEqual(inBoards, {
    query: "",
    highlight: 0,
    promptId: null,
    group: "Boards",
  });
});

test("typing and moving inside a group keep the group", () => {
  const typed = paletteReducer(inBoards, { type: "query", query: "gar" });
  assert.deepEqual(typed, {
    query: "gar",
    highlight: 0,
    promptId: null,
    group: "Boards",
  });
  assert.equal(
    paletteReducer(typed, { type: "move", delta: 1, count: 2 }).group,
    "Boards",
  );
});

test("entering a prompt from a group keeps the group and leaving the prompt returns to it", () => {
  const prompted = paletteReducer(inBoards, {
    type: "enter-prompt",
    commandId: PROMPT,
  });
  assert.deepEqual(prompted, {
    query: "",
    highlight: 0,
    promptId: PROMPT,
    group: "Boards",
  });
  assert.deepEqual(paletteReducer(prompted, { type: "leave-prompt" }), {
    ...INITIAL_PALETTE,
    group: "Boards",
  });
});
