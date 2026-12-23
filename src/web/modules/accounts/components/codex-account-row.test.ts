import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_USAGE_THRESHOLDS } from "../../../../shared/usage-thresholds.js";
import type { CodexAccount } from "../../../../shared/types.js";
import { CodexAccountRow } from "./CodexAccountRow.js";

function render(account?: CodexAccount) {
  const html = renderToStaticMarkup(
    createElement(CodexAccountRow, {
      account,
      now: 1700000000000,
      thresholds: DEFAULT_USAGE_THRESHOLDS,
      onRecheck: () => {},
    }),
  );
  assert.equal(html.match(/<button/g)?.length, 1);
  assert.match(html, />Recheck<\/button>/);
  assert.doesNotMatch(html, /<input|data-account-id|draggable/);
  assert.match(
    html,
    /The switch to Codex is not active yet. Dispatch starts each session on a Claude account./,
  );
  return html;
}
test("pending hides usage and disables Recheck", () => {
  assert.match(render(), /Checking Codex….*disabled=""/);
});
for (const [state, copy] of [
  ["not-installed", "Codex is not installed."],
  ["too-old", "Codex is too old. Update to 0.178.0 or later."],
  ["not-logged-in", "Run codex login in a terminal"],
  ["error", "Dispatch could not check Codex."],
] as const) {
  test(state, () => {
    const html = render({ state, version: null });
    assert.ok(html.includes(copy));
    assert.doesNotMatch(html, /disabled=|data-tone=/);
  });
}
test("ready distinguishes missing usage and windows and uses Unix seconds", () => {
  const account = {
    state: "ready",
    version: null,
    maskedEmail: "ab***@example.org",
    plan: "plus",
  } as const;
  assert.match(render(account), /Usage could not be read/);
  assert.match(
    render({ ...account, usage: { atLimit: false } }),
    /No usage window reported/,
  );
  for (const atLimit of [true, false, null]) {
    const html = render({
      ...account,
      usage: {
        atLimit,
        weekly: { usedPercent: 100, resetsAt: 1700003600 },
        session: { usedPercent: 2, resetsAt: null },
      },
    });
    assert.match(
      html,
      /ab\*\*\*@example.org.*plus.*Weekly 100% \(resets 1h 0m\).*Session 2%/,
    );
    assert.equal(html.includes("At limit"), atLimit === true);
  }
});

test("missing method copy applies only at or above the minimum release", () => {
  for (const version of ["0.177.99", "0.178.0-beta.1"]) {
    assert.ok(
      render({ state: "too-old", version }).includes(
        `Codex ${version} is too old. Update to 0.178.0 or later.`,
      ),
    );
  }
  for (const version of [
    "0.178.0",
    "0.178.0+build",
    "0.178.1-beta",
    "0.179.0",
    "1.0.0",
  ]) {
    assert.ok(
      render({ state: "too-old", version }).includes(
        `Codex ${version} is not supported. A method that Dispatch needs is missing.`,
      ),
    );
  }
});

test("a reported limit gives both usage dots the critical tone without changing the percentages", () => {
  for (const atLimit of [false, null, true]) {
    const html = render({
      state: "ready",
      version: null,
      usage: {
        atLimit,
        weekly: { usedPercent: 42, resetsAt: null },
        session: { usedPercent: 2, resetsAt: null },
      },
    });
    const tone = atLimit === true ? "down" : "ok";
    assert.equal(html.split(`data-tone="${tone}"`).length - 1, 2);
    assert.match(html, /Weekly 42%.*Session 2%/);
  }
});
