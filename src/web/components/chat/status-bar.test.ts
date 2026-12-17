import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  emptySessionUsage,
  statusBarView,
  type SessionUsage,
} from "../../../shared/session-usage.js";
import { SessionChat } from "./SessionChat.js";
import { StatusBar } from "./StatusBar.js";

const tokens = { input: 100, cacheRead: 10, cacheWrite: 2, output: 3 };
function render(values: Partial<SessionUsage> | null, budget = false) {
  const usage = values && { ...emptySessionUsage(), ...values };
  const view = statusBarView({
    live: true,
    usage,
    now: 61000,
    budget: budget ? { spent: 2, limit: 5 } : null,
  });
  return renderToStaticMarkup(
    createElement(StatusBar, {
      view: { ...view, tokens: usage?.tokens ?? null },
    }),
  );
}
test("loading, unavailable and empty sessions keep an empty 24 pixel row", () => {
  for (const values of [null, {}]) {
    const html = render(values);
    assert.match(html, /h-6/);
    assert.doesNotMatch(html, /button|progress|Budget/);
  }
});
test("one long branch keeps the full title and a narrow sheet trigger", () => {
  const branch = "b".repeat(200);
  const html = render({ branch });
  assert.ok(html.includes('title="' + branch + '"'));
  assert.match(html, /truncate/);
  assert.match(html, /hidden[^"]*@xl\/chat:flex/);
  assert.match(html, /@xl\/chat:hidden/);
  assert.match(html, /aria-label="More session values"/);
  assert.doesNotMatch(html, /Budget| of |progress/);
});
test("context is visible on phones and opens details only with token counts", () => {
  const html = render({ contextUsed: 72, contextMax: 100 });
  assert.match(html, /text-\(--status-stale\)/);
  assert.doesNotMatch(html, /aria-label="Context details/);
  const high = render({ contextUsed: 112, contextMax: 100, tokens });
  assert.match(high, /aria-label="Context details/);
  assert.match(high, /112%/);
  assert.match(high, /translateX\(-?0%\)/);
  assert.match(high, /text-destructive-text/);
  assert.doesNotMatch(high, /Compact|Clear/);
});
test("all items fit one row with reset information and a budget", () => {
  const html = render(
    {
      model: "model-x",
      effort: "high",
      contextUsed: 112,
      contextMax: 200,
      tokens,
      costUsd: 1,
      startedAt: new Date(0).toISOString(),
      windows: [
        { label: "Weekly", percent: 38, resetsAt: "2026-12-21T10:00:00Z" },
      ],
      branch: "feat/a",
      folder: "/repo",
      permissionMode: "plan",
    },
    true,
  );
  for (const text of [
    "model-x",
    "high",
    "56%",
    "Weekly 38%",
    "Resets",
    "$1.00",
    "$2.00 of $5.00",
    "1m 1s",
    "feat/a",
    'title="/repo">repo</span>',
    "Plan",
    "tabular-nums",
    "font-mono",
  ])
    assert.ok(html.includes(text), text);
});

test("the same session snapshot shows increasing elapsed time", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 61000 });
  const view = {
    ...statusBarView({
      usage: { ...emptySessionUsage(), startedAt: new Date(0).toISOString() },
      live: true,
      now: 0,
    }),
    tokens: null,
    startedAt: 0,
  };
  const html = () => renderToStaticMarkup(createElement(StatusBar, { view }));
  assert.match(html(), /1m 1s/);
  t.mock.timers.tick(1000);
  assert.match(html(), /1m 2s/);
});

test("the session places context below the composer and outside the wide items", () => {
  const statusBar = {
    ...statusBarView({
      usage: {
        ...emptySessionUsage(),
        contextUsed: 112,
        contextMax: 100,
        branch: "feature",
      },
      live: true,
    }),
    tokens,
  };
  const html = renderToStaticMarkup(
    createElement(SessionChat, {
      sessionId: "s",
      load: "success",
      found: true,
      events: [],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: null,
      composer: { enabled: true },
      sendPending: false,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: () => Promise.resolve(true),
      live: true,
      statusBar,
    }),
  );
  const composer = html.indexOf("textarea");
  const context = html.indexOf("Context details");
  const wide = html.indexOf("@xl/chat:flex", context);
  assert.ok(composer >= 0 && context > composer && wide > context);
  assert.ok(html.indexOf('title="feature"') > wide);
  assert.ok(html.indexOf("More session values") > wide);
});

test("the context trigger aligns tokens with the start of the progress bar", () => {
  for (const contextMax of [null, 200]) {
    const html = render({ contextUsed: 112, contextMax, tokens });
    const trigger = html.match(
      /<button[^>]*aria-label="Context details[^>]*>/,
    )?.[0];
    assert.ok(trigger);
    assert.match(trigger, /justify-start/);
    assert.match(trigger, /text-left/);
  }
});
