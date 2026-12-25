import assert from "node:assert/strict";
import { test } from "node:test";
import {
  permissionText,
  emptySessionUsage,
  contextUsed,
  contextLevel,
  contextText,
  statusBarView,
  usageWindows,
} from "./session-usage.js";
test("loading and missing data reserve a live row", () => {
  for (const usage of [null, emptySessionUsage()])
    assert.deepEqual(statusBarView({ live: true, usage }), {
      reserved: true,
      items: [],
    });
});
test("context counts have a unit when no percentage is available", () => {
  for (const [used, text] of [
    [1, "1 token"],
    [850, "850 tokens"],
    [12000, "12k tokens"],
    [1500000, "1.5M tokens"],
  ] as const)
    assert.equal(contextText({ used, max: null, panePercent: null }), text);
});

test("without a count only a known pane percentage shows context", () => {
  const usage = emptySessionUsage();
  assert.deepEqual(statusBarView({ live: true, usage }).items, []);
  assert.deepEqual(
    statusBarView({ live: true, usage, panePercent: 38 }).items,
    [{ kind: "context", text: "38%", level: "ok", width: 38 }],
  );
});

test("context excludes output and only bar width is capped", () => {
  assert.equal(
    contextUsed({ input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }),
    6,
  );
  assert.deepEqual([69.9, 70, 85].map(contextLevel), ["ok", "warn", "high"]);
  assert.equal(
    contextText({ used: 137000, max: null, panePercent: null }),
    "137k tokens",
  );
  assert.equal(
    contextText({ used: 76000, max: null, panePercent: 38 }),
    "38% 76k",
  );
  const usage = { ...emptySessionUsage(), contextUsed: 112, contextMax: 100 };
  assert.deepEqual(statusBarView({ live: true, usage }).items, [
    { kind: "context", text: "112% 112/100", level: "high", width: 100 },
  ]);
  assert.equal(
    statusBarView({
      live: true,
      usage: { ...usage, contextMax: null },
      panePercent: 38,
    }).items[0].width,
    38,
  );
});
test("retain full branch and omit unset budget and duplicate controls", () => {
  const branch = "x".repeat(200);
  const usage = { ...emptySessionUsage(), branch, model: "x", effort: "high" };
  assert.deepEqual(
    statusBarView({ live: true, usage, hasModelControl: true }).items,
    [{ kind: "branch", text: branch }],
  );
});
test("account windows preserve resets and exclude unrelated kinds", () => {
  const windows = ["session", "weekly_all", "weekly_scoped", "other"].map(
    (kind) => ({
      kind,
      label:
        kind === "session"
          ? "Session"
          : kind === "weekly_all"
            ? "Weekly"
            : "Weekly Team",
      percent: 5,
      resetsAt: "later",
      isActive: true,
      periodStart: null,
      periodEnd: null,
    }),
  );
  assert.deepEqual(
    usageWindows({ usage: { windows } }),
    ["5h", "Week", "Weekly Team"].map((label) => ({
      label,
      percent: 5,
      resetsAt: "later",
    })),
  );
});

test("all supplied values include elapsed time and independent budget spend", () => {
  const startedAt = "2026-12-18T10:00:00Z";
  const usage = {
    ...emptySessionUsage(),
    model: "x",
    effort: "high",
    contextUsed: 340000,
    contextMax: 1000000,
    windows: [{ label: "5h", percent: 10, resetsAt: null }],
    costUsd: 0,
    startedAt,
    branch: "main",
    folder: "/repo",
    permissionMode: "ask" as const,
  };
  const view = statusBarView({
    live: true,
    usage,
    now: Date.parse(startedAt) + 61000,
    budget: { spent: 3, limit: 5 },
  });
  assert.deepEqual(
    view.items.map((item) => item.text),
    [
      "x",
      "high",
      "34% 340k/1.0M",
      "5h 10%",
      "$3.00 of $5.00",
      "$0.00",
      "1m 1s",
      "main",
      "repo",
      "Ask",
    ],
  );
});

test("the folder label keeps only the repository name and preserves the path for hover", () => {
  for (const folder of ["/work/team/repo", "/work/team/repo/"]) {
    const usage = { ...emptySessionUsage(), folder };
    assert.deepEqual(statusBarView({ live: true, usage }).items, [
      { kind: "folder", text: "repo", title: folder },
    ]);
  }
});

test("budget spend replaces an identical cost but keeps a different session cost", () => {
  const amounts = (costUsd: number) =>
    statusBarView({
      live: true,
      usage: { ...emptySessionUsage(), costUsd },
      budget: { spent: 3, limit: 10 },
    }).items.map((item) => item.text);
  assert.deepEqual(amounts(3), ["$3.00 of $10.00"]);
  assert.deepEqual(amounts(1), ["$3.00 of $10.00", "$1.00"]);
});

test("automatic permissions have a readable label", () => {
  assert.equal(permissionText("auto"), "Auto");
});

test("chat usage names match the composer and cards keep their labels", () => {
  for (const [permissionMode, chatLabel, cardLabel] of [
    ["ask", "Supervised", "Ask"],
    ["acceptEdits", "Auto-accept edits", "Accept edits"],
    ["auto", "Auto", "Auto"],
    ["skip", "Full access", "Skip permissions"],
  ] as const) {
    const usage = { ...emptySessionUsage(), permissionMode };
    for (const chat of [true, false]) {
      assert.equal(
        statusBarView({ usage, live: true, chat }).items.find(
          (item) => item.kind === "permission",
        )?.text,
        chat ? chatLabel : cardLabel,
      );
    }
  }
});
