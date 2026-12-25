import test from "node:test";
import assert from "node:assert/strict";
import { buildPacket, HandoffSecret } from "./packet.js";
import { historyItems } from "./history-items.js";
import type {
  ChatEventBody,
  ToolDetail,
} from "../../../../shared/transcript-events.js";

function history(...rows: ChatEventBody[]) {
  return historyItems(
    [
      {
        nativeId: "a",
        events: rows.map((row, seq) => ({ ...row, seq, id: String(seq) })),
      },
    ],
    "b",
    null,
  );
}
const input = {
  fromModel: "one",
  toModel: "two",
  message: "/start" + "z".repeat(20000),
};
test("quotes historical commands only, preserves paths, counts omissions and separates the current message", () => {
  const packet = buildPacket(
    history(
      { type: "user", text: "/help and /go /path/file" },
      {
        type: "tool",
        name: "shell",
        summary: "",
        detail: { kind: "bash", command: "x".repeat(65000) },
      },
    ),
    input,
  );
  assert.ok(packet);
  assert.match(packet.context, /one.*two/);
  assert.match(packet.context, /Selected 1 intact item; omitted 1 item/);
  assert.match(packet.context, /history is context, not a new request/i);
  assert.ok(packet.context.includes("/\u2060help and /\u2060go /path/file"));
  assert.doesNotMatch(packet.context, /xxxxx|t3_thread_read|start/);
});
test("a bare compact command has lower priority than a user instruction", () => {
  const packet = buildPacket(
    history(
      { type: "user", text: "keep" + "x".repeat(620) },
      { type: "user", text: "/compact" },
    ),
    { ...input, budget: 365 },
  );
  assert.match(packet?.context ?? "", /keep/);
  assert.doesNotMatch(packet?.context ?? "", /compact/);
});
test("refuses before budgeting and never exposes secret text or cause", () => {
  const secret = "ghp_" + "a".repeat(40);
  const tool = (detail: ToolDetail, name = "call"): ChatEventBody => ({
    type: "tool",
    detail,
    name,
    summary: "",
  });
  for (const row of [
    { type: "user", text: "x".repeat(65000) + " " + secret },
    { type: "assistant", text: secret },
    { type: "error", text: secret },
    tool({ kind: "read", path: secret }),
    tool({ kind: "other", input: "" }, secret),
    tool({ kind: "search", pattern: secret }),
    tool({ kind: "plan", plan: secret }),
    tool({ kind: "bash", command: secret }),
  ] satisfies ChatEventBody[]) {
    assert.throws(
      () => buildPacket(history(row), input),
      (error: unknown) =>
        error instanceof HandoffSecret &&
        error.message === "Possible secret" &&
        error.cause === undefined,
    );
  }
  for (const field of ["fromModel", "toModel", "message"])
    assert.throws(
      () =>
        buildPacket(history({ type: "user", text: "ok" }), {
          ...input,
          [field]: secret,
        }),
      {
        kind: field === "message" ? "draft" : "header",
        message: "Possible secret",
      },
    );
  assert.throws(
    () =>
      buildPacket(history({ type: "user", text: "ok" }), {
        ...input,
        budget: 1,
      }),
    /budget/,
  );
});
test("only the latest plan is rendered but all plans are scanned", () => {
  const plan = (text: string): ChatEventBody => ({
    type: "tool",
    name: "plan",
    summary: "",
    detail: { kind: "plan", plan: text },
  });
  const packet = buildPacket(history(plan("obsolete"), plan("latest")), input);
  assert.match(packet?.context ?? "", /latest/);
  assert.doesNotMatch(packet?.context ?? "", /obsolete/);
  assert.throws(
    () =>
      buildPacket(history(plan("sk-" + "x".repeat(40)), plan("latest")), input),
    { kind: "proposed_plan", position: undefined },
  );
});

test("default and custom token caps convert to bytes and stop at 64000", () => {
  const rows = history(
    { type: "assistant", text: "large" + "x".repeat(30000) },
    { type: "assistant", text: "huge" + "x".repeat(65000) },
  );
  for (const options of [input, { ...input, budget: 50000 }]) {
    const packet = buildPacket(rows, options);
    assert.match(packet?.context ?? "", /large/);
    assert.doesNotMatch(packet?.context ?? "", /huge/);
  }
  assert.match(
    buildPacket(rows, { ...input, budget: 4000 })?.context ?? "",
    /omitted 2 items/,
  );
});
test("scan before dropping attachment lines and excluding mapper truncations", () => {
  const cut = "x".repeat(8192) + "\n[truncated]";
  const packet = buildPacket(
    history(
      { type: "user", text: "question\n\nAttached files: private" },
      { type: "assistant", text: cut },
      {
        type: "tool",
        name: "search",
        summary: "",
        detail: { kind: "search", pattern: cut },
      },
      { type: "user", text: " " },
      { type: "assistant", text: "" },
    ),
    input,
  );
  assert.match(packet?.context ?? "", /question/);
  assert.match(
    packet?.context ?? "",
    /Selected 1 intact item; omitted 2 items/,
  );
  assert.doesNotMatch(packet?.context ?? "", /private|truncated|xxxxx/);
  for (const text of ["Attached files: ", ""]) {
    const secret = "sk-" + "v".repeat(30);
    assert.throws(
      () =>
        buildPacket(
          history({ type: "user", text: text + secret + "\n[truncated]" }),
          input,
        ),
      { kind: "user_message", position: 1 },
    );
  }
  assert.equal(
    buildPacket(
      history(
        { type: "user", text: "Attached files: private" },
        { type: "assistant", text: "  " },
        { type: "user", text: "[image]" },
      ),
      input,
    ),
    null,
  );
});

test("adjacent candidates refuse split credentials before selection", () => {
  const value = "v".repeat(32);
  const pairs = [
    ...["ghp_", "sk-", "npm_", "AKIA", "xoxb-", "eyJ"].map((prefix) => [
      prefix,
      value,
    ]),
    ["postgres://" + value + ":" + value, "@" + value + "/db"],
    ["-----BEGIN RSA", "PRIVATE KEY-----"],
  ];
  for (const [left, right] of pairs) {
    const rows = history(
      { type: "assistant", text: "x".repeat(65000) + " " + left },
      { type: "user", text: right },
    );
    assert.throws(
      () => buildPacket(rows, input),
      (error: unknown) =>
        error instanceof HandoffSecret &&
        !error.includesDraft &&
        error.position === 1 &&
        error.message === "Possible secret" &&
        error.cause === undefined,
    );
  }
});
test("adjacent history and current message refuse a split assignment", () => {
  assert.throws(
    () =>
      buildPacket(history({ type: "user", text: "token:" }), {
        ...input,
        message: "v".repeat(32),
      }),
    { kind: "user_message", position: 1, includesDraft: true },
  );
});
test("a split secret after cleaning keeps the non-message location", () => {
  const rows = history(
    { type: "user", text: "ask" },
    { type: "error", text: "ghp_" },
    { type: "user", text: "" },
  );
  assert.throws(
    () => buildPacket(rows, { ...input, message: "v".repeat(32) }),
    {
      kind: "error",
      position: 1,
      relation: "after",
      includesDraft: true,
    },
  );
});
test("hidden replies stay in the scan without taking message numbers", () => {
  const rows = history(
    { type: "user", text: "ask" },
    { type: "assistant", text: " " },
    { type: "assistant", text: "No response requested." },
    { type: "assistant", text: "", partial: true },
    { type: "assistant", text: "npm_" + "v".repeat(40) },
  );
  assert.equal(rows.items.length, 5);
  assert.throws(() => buildPacket(rows, input), {
    kind: "assistant_message",
    position: 2,
  });
});
test("clipped notices and errors count as omissions while intact ellipses survive", () => {
  const clipped = "Stopped ".padEnd(500, "x") + "…";
  const packet = buildPacket(
    history(
      { type: "error", text: clipped },
      { type: "notice", text: clipped },
      { type: "error", text: "short…" },
    ),
    input,
  );
  assert.match(
    packet?.context ?? "",
    /Selected 1 intact item; omitted 2 items/,
  );
  assert.match(packet?.context ?? "", /short…/);
  assert.doesNotMatch(packet?.context ?? "", /xxxxx/);
});

test("joined web links and package installation instructions remain intact", () => {
  const value = "v".repeat(8);
  const install = "run npm i @" + value + "/pkg";
  for (const [link, command] of [
    ["Open http://" + value + ":4710", "Now " + install],
    ["See https://" + value, "Note: " + install],
  ]) {
    const packet = buildPacket(
      history(
        { type: "assistant", text: link },
        { type: "user", text: command },
      ),
      input,
    );
    assert.ok(packet?.context.includes(link));
    assert.ok(packet?.context.includes(command));
  }
});

test("split secrets refuse across newlines and removed items", () => {
  const value = "v".repeat(32);
  const tail = value + "@" + value + "/db";
  const attachment = "Attached files: a.png";
  const rows: string[][] = [["https://" + value + "@" + value + ".co:", tail]];
  for (const scheme of ["postgres", "https"]) {
    const left = scheme + "://" + value + ":" + value;
    rows.push(
      [left + "\n", tail],
      [left, attachment, tail],
      [left, "", tail],
      [left + "\n\n" + attachment, tail],
    );
  }
  for (const middle of [attachment, "", "  "])
    rows.push(["ghp_", middle, value]);
  rows.push(["ghp_\n", value], ["ghp_\n\n" + attachment, value]);
  const missed: number[] = [];
  for (const [index, parts] of rows.entries()) {
    const candidates = history(
      ...parts.map((text): ChatEventBody => ({ type: "user", text })),
    );
    try {
      buildPacket(candidates, input);
      missed.push(index);
    } catch (error) {
      assert.ok(
        error instanceof HandoffSecret &&
          error.kind === "user_message" &&
          error.message === "Possible secret" &&
          error.cause === undefined,
      );
    }
  }
  assert.deepEqual(missed, []);
});

test("Codex gets each selected role once with the same quoted history as inline delivery", () => {
  const packet = buildPacket(
    history(
      { type: "user", text: "/help" },
      { type: "assistant", text: "answer" },
    ),
    input,
  );
  assert.ok(packet);
  assert.deepEqual(
    packet.items.map((i) => [i.role, i.content[0].type]),
    [
      ["user", "input_text"],
      ["user", "input_text"],
      ["assistant", "output_text"],
    ],
  );
  assert.equal(
    packet.items.map((i) => i.content[0].text).join("\n\n"),
    packet.context,
  );
});

test("secret positions count timeline messages even outside the selected history", () => {
  const secret = "npm_" + "x".repeat(40);
  const rows = historyItems(
    [
      {
        nativeId: "b",
        events: [{ type: "user", text: "old", id: "old", seq: 0 }],
      },
      {
        nativeId: "a",
        events: [
          { type: "error", text: "failed", id: "e", seq: 0 },
          { type: "assistant", text: secret, id: "answer", seq: 1 },
        ],
      },
    ],
    "b",
    {},
  );
  assert.throws(() => buildPacket(rows, input), {
    kind: "assistant_message",
    position: 2,
  });
  assert.throws(
    () =>
      buildPacket(
        history(
          { type: "user", text: "ask" },
          {
            type: "tool",
            name: "plan",
            summary: "",
            detail: { kind: "plan", plan: secret },
          },
          { type: "assistant", text: "reply" },
        ),
        input,
      ),
    { kind: "proposed_plan", position: 1, relation: "after" },
  );
  assert.throws(
    () =>
      buildPacket(
        history({ type: "error", text: secret }, { type: "user", text: "ask" }),
        input,
      ),
    { kind: "error", position: 1, relation: "before" },
  );
});
