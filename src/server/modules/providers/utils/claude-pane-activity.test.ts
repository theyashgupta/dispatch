import { activityView } from "../../../../shared/chat-activity.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readPaneActivity } from "./claude-pane-activity.js";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const PROMPT = ["─".repeat(40), "❯ ", "─".repeat(40), "  ? for shortcuts"];

void test("a spinner row gives a status item and ignores the elapsed time", () => {
  const pane = [
    "❯ build it",
    "",
    "✻ Effecting… (2m 6s · ↓ 4.7k tokens)",
    "",
    ...PROMPT,
  ].join("\n");
  assert.deepEqual(readPaneActivity(pane, NOW), {
    items: [{ kind: "status", label: "Effecting", detail: "4.7k tokens" }],
    at: NOW.toISOString(),
  });
});

void test("the thinking flag and a missing paren part are read", () => {
  const thinking = readPaneActivity(
    "✶ Pondering… (12s · ↑ 1.2k tokens · thinking)",
    NOW,
  );
  assert.deepEqual(thinking?.items, [
    {
      kind: "status",
      label: "Pondering",
      detail: "1.2k tokens",
      thinking: true,
    },
  ]);
  assert.deepEqual(readPaneActivity("✻ Pondering…", NOW)?.items, [
    { kind: "status", label: "Pondering" },
  ]);
});

void test("only the model row right above the spinner is live, in both bullet phases", () => {
  for (const live of [
    "⏺ Reviewing using Opus 5.5",
    "  Reviewing using Opus 5.5",
  ]) {
    const pane = [
      "❯ go",
      "● Advising using Fable 5.2",
      "",
      live,
      "",
      "✻ Effecting… (3s)",
      "  ⎿  Tip: a hint line",
      ...PROMPT,
    ].join("\n");
    assert.deepEqual(
      readPaneActivity(pane, NOW)?.items.map((i) => [i.kind, i.label]),
      [
        ["model", "Reviewing using Opus 5.5"],
        ["status", "Effecting"],
      ],
    );
  }
});

void test("a finished model row with its result line is not live", () => {
  const pane = [
    "❯ go",
    "⏺ Advising using Fable 5.2",
    "  ⎿  ✔ Advisor has reviewed the conversation",
    "✻ Effecting…",
    ...PROMPT,
  ].join("\n");
  assert.deepEqual(
    readPaneActivity(pane, NOW)?.items.map((i) => i.kind),
    ["status"],
  );
});

void test("a running tool block gives a tool item with the last 8 output lines", () => {
  const out = Array.from({ length: 10 }, (_, i) => `  ⎿  line ${i + 1}`);
  const pane = [
    "⏺ Bash(npm run build)",
    ...out,
    "  ⎿  Running…",
    "✻ Effecting… (5s)",
    ...PROMPT,
  ].join("\n");
  const tool = readPaneActivity(pane, NOW)?.items[0];
  assert.equal(tool?.kind, "tool");
  assert.equal(tool?.label, "Bash · npm run build");
  assert.deepEqual(
    tool?.detail?.split("\n"),
    out.slice(2).map((l) => l.replace("  ⎿  ", "")),
  );
});

void test("a long tool input is cut to 80 characters", () => {
  const pane = [
    `⏺ Bash(curl https://example.test/${"a".repeat(120)})`,
    "✻ Effecting… (5s)",
  ].join("\n");
  assert.equal(readPaneActivity(pane, NOW)?.items[0]?.label.length, 80);
});

void test("a finished tool with assistant text after it and no spinner is not activity", () => {
  const pane = [
    "⏺ Read(src/a.ts)",
    "  ⎿  Read 3 lines",
    "⏺ Done, nothing else to do.",
    ...PROMPT,
  ].join("\n");
  assert.equal(readPaneActivity(pane, NOW), null);
});

void test("an idle pane gives null, also with a draft in the composer", () => {
  assert.equal(readPaneActivity(["⏺ Hello.", ...PROMPT].join("\n"), NOW), null);
  assert.equal(readPaneActivity("", NOW), null);
});

void test("a spinner above a drafted composer is still found", () => {
  const pane = [
    "✻ Effecting… (5s)",
    "─".repeat(40),
    "❯ half typed text",
    "─".repeat(40),
  ].join("\n");
  assert.equal(readPaneActivity(pane, NOW)?.items[0]?.label, "Effecting");
});

void test("a spinner row from an earlier turn above the last user prompt is ignored", () => {
  const pane = [
    "✻ Effecting… (5s)",
    "❯ next question",
    "⏺ Answer.",
    ...PROMPT,
  ].join("\n");
  assert.equal(readPaneActivity(pane, NOW), null);
});

void test("a finished tool block above a spinner is not a tool item", () => {
  const pane = [
    "❯ go",
    "⏺ Read(src/a.ts)",
    "  ⎿  Read 3 lines",
    "✻ Pondering…",
    ...PROMPT,
  ].join("\n");
  assert.deepEqual(
    readPaneActivity(pane, NOW)?.items.map((i) => i.kind),
    ["status"],
  );
});

void test("a tool block with no result line yet under a spinner is a tool item", () => {
  const pane = ["⏺ Read(src/a.ts)", "✻ Pondering…", ...PROMPT].join("\n");
  assert.deepEqual(
    readPaneActivity(pane, NOW)?.items.map((i) => i.kind),
    ["tool", "status"],
  );
});

void test("assistant prose that contains using is not a model row", () => {
  const prose = [
    "⏺ Fixing using the helper is simpler.",
    "✻ Pondering…",
    ...PROMPT,
  ].join("\n");
  assert.deepEqual(
    readPaneActivity(prose, NOW)?.items.map((i) => i.kind),
    ["status"],
  );
  const finished = ["⏺ Testing using vitest passed.", ...PROMPT].join("\n");
  assert.equal(readPaneActivity(finished, NOW), null);
});

void test("a model row without a spinner is not activity", () => {
  assert.equal(
    readPaneActivity(["⏺ Advising using Fable 5.2", ...PROMPT].join("\n"), NOW),
    null,
  );
});

const LIVE_BASH = [
  "  ⎿  step 4",
  "     step 5",
  "     step 6",
  "     … +3 lines (1m 12s · timeout 2m)",
  "     (ctrl+b twice to run in background)",
  "",
  "✳ Brewing… (1m 20s · ↓ 1.6k tokens)",
  ...PROMPT,
];

void test("a running Bash with live output gives its lines and a start time in both bullet phases", () => {
  for (const header of ["⏺ Bash(npm run build)", "  Bash(npm run build)"]) {
    const items = readPaneActivity(
      ["❯ go", "⏺ Read(a.ts)", "  ⎿  Read 3 lines", header, ...LIVE_BASH].join(
        "\n",
      ),
      NOW,
    )?.items;
    assert.deepEqual(items?.[0], {
      kind: "tool",
      label: "Bash · npm run build",
      work: { kind: "command", input: "npm run build" },
      startedAt: "2026-12-17T09:58:48.000Z",
      detail: "step 4\nstep 5\nstep 6",
    });
  }
});

void test("a finished or backgrounded Bash above a spinner is not a tool item", () => {
  const finished = ["  ⎿  step 1", "     … +9 lines (ctrl+o to expand)"];
  const background = ["  ⎿  Running in the background (↓ to manage)"];
  for (const below of [finished, background]) {
    const pane = [
      "❯ go",
      "⏺ Bash(npm test)",
      ...below,
      "✻ Brewing…",
      ...PROMPT,
    ];
    assert.deepEqual(
      readPaneActivity(pane.join("\n"), NOW)?.items.map((i) => i.kind),
      ["status"],
    );
  }
});

void test("a short running Bash with a wrapped header gives its output and start time", () => {
  for (const header of ["⏺ Bash(cd app", "  Bash(cd app"]) {
    const pane = [
      "❯ go",
      header,
      "      npm run build)",
      "  ⎿  built one",
      "     built two",
      "     (4s · timeout 2m)",
      "     (ctrl+b twice to run in background)",
      "",
      "✽ Brewing… (9s)",
      ...PROMPT,
    ].join("\n");
    assert.deepEqual(readPaneActivity(pane, NOW)?.items[0], {
      kind: "tool",
      label: "Bash · cd app",
      work: { kind: "command", input: "cd app" },
      startedAt: "2026-12-17T09:59:56.000Z",
      detail: "built one\nbuilt two",
    });
  }
});

void test("pane tools supply plain words for chat without a transcript", () => {
  for (const [row, label] of [
    ["Bash(npm test)", "Running npm test"],
    ["Read(src/a.ts)", "Reading src/a.ts"],
    ["Edit(src/b.ts)", "Editing src/b.ts"],
    ["Update(src/b.ts)", "Editing src/b.ts"],
    ["Grep(pattern)", "Running Grep · pattern"],
  ]) {
    const activity = readPaneActivity(
      "⏺ " + row + "\n  ⎿  Running…\n✻ Effecting… (5s)",
      NOW,
    );
    assert.equal(activityView(activity, [], NOW.getTime()).tool?.label, label);
  }
});
