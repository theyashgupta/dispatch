import test from "node:test";
import assert from "node:assert/strict";
import {
  historyCost,
  selectHistory,
  renderHistory,
  handoffByteCap,
} from "./budget.js";
import type { HistoryItem } from "./history-items.js";

function item(
  kind: HistoryItem["kind"],
  id: string,
  text = "x".repeat(500),
): HistoryItem {
  return {
    kind,
    itemId: id,
    text,
    role: kind === "user_message" ? "user" : "assistant",
    nativeId: "a",
    status: "completed",
  };
}
test("cost includes UTF-8 JSON response framing and reserve", () => {
  const header = '日"\n';
  assert.equal(
    historyCost([], header),
    Buffer.byteLength(
      JSON.stringify([
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: header }],
        },
      ]),
    ) + 256,
  );
  const rows = Array.from({ length: 150 }, (_, i) =>
    item("assistant_message", String(i), header.repeat(20)),
  );
  const selected = selectHistory(rows, "context", 4000);
  assert.ok(historyCost(selected.messages, selected.context) <= 4000);
  assert.ok(selected.omittedItems > 20);
  assert.match(selected.context, /older omitted/);
});
test("orders instruction, answer, original constraint, outcome, edit, conversation and references", () => {
  const rows = [
    item("user_message", "first"),
    item("dynamic_tool", "tool"),
    item("error", "error"),
    item("file_change", "edit"),
    item("command_execution", "outcome"),
    item("proposed_plan", "plan"),
    item("assistant_message", "huge", "日".repeat(16000)),
    item("assistant_message", "answer"),
    item("user_message", "last"),
    item("web_search", "search"),
  ];
  const priority = [
    "last",
    "answer",
    "first",
    "outcome",
    "edit",
    "plan",
    "error",
    "search",
    "tool",
  ];
  for (let count = 1; count <= priority.length; count++) {
    const result = selectHistory(rows, "coverage", 850 + count * 690);
    assert.deepEqual(
      result.messages.map((m) => m.itemId),
      rows
        .filter((row) => priority.slice(0, count).includes(row.itemId))
        .map((row) => row.itemId),
    );
    assert.equal(result.omittedItems, rows.length - count);
    assert.doesNotMatch(renderHistory(result.messages, result.context), /日/);
  }
});

test("converts token caps before byte selection", () => {
  assert.equal(handoffByteCap(), 64000);
  assert.equal(handoffByteCap(900), 3600);
  assert.equal(handoffByteCap(20000), 64000);
});
