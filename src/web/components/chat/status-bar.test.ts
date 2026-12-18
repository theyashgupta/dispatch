import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  emptySessionUsage,
  statusBarView,
  type SessionUsage,
} from "../../../shared/session-usage.js";
import { STATUS_VALUES } from "../../../shared/status-values.js";
import { SessionChat } from "./SessionChat.js";
import { StatusBar, SessionValues } from "./StatusBar.js";

function withSelection(selection: string[], renderHtml: () => string) {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) =>
          key === "dsp.chat.status-values" ? JSON.stringify(selection) : null,
      },
    },
  });
  try {
    return renderHtml();
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
}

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
test("loading, unavailable and empty sessions keep a customizable 24 pixel row", () => {
  for (const values of [null, {}]) {
    const html = render(values);
    assert.match(html, /h-6/);
    assert.doesNotMatch(html, /More session values|progress|Budget/);
  }
});
test("one long branch keeps the full title and a narrow sheet trigger", () => {
  const branch = "b".repeat(200);
  const html = render({ branch });
  assert.ok(html.includes('title="Branch, ' + branch + '"'));
  assert.match(html, /truncate/);
  assert.match(html, /hidden[^"]*@xl\/chat:flex/);
  assert.match(html, /@xl\/chat:hidden/);
  assert.match(html, /aria-label="More session values"/);
  assert.doesNotMatch(html, /Budget| of |progress/);
});
test("context is visible on phones and opens details only with token counts", () => {
  const html = render({ contextUsed: 72, contextMax: 100 });
  assert.match(html, /text-\(--status-stale\)/);
  assert.doesNotMatch(html, /<button[^>]*aria-label="Context window/);
  const high = render({ contextUsed: 112, contextMax: 100, tokens });
  assert.match(high, /aria-label="Context window/);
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
        { label: "Week", percent: 38, resetsAt: "2026-12-21T10:00:00Z" },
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
    "Week 38%",
    "Resets",
    "$1.00",
    "$2.00 of $5.00",
    "1m 1s",
    "feat/a",
    'title="Folder, /repo"',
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
  const context = html.indexOf("Context window");
  const wide = html.indexOf("@xl/chat:flex", context);
  assert.ok(composer >= 0 && context > composer && wide > context);
  assert.ok(html.indexOf('title="Branch, feature"') > wide);
  assert.ok(html.indexOf("More session values") > wide);
});

test("the context trigger aligns tokens with the start of the progress bar", () => {
  for (const contextMax of [null, 200]) {
    const html = render({ contextUsed: 112, contextMax, tokens });
    const trigger = html.match(
      /<button[^>]*aria-label="Context window[^>]*>/,
    )?.[0];
    assert.ok(trigger);
    assert.match(trigger, /justify-start/);
    assert.match(trigger, /text-left/);
  }
});

test("the wide row inherits one gap and reserves only the usual number widths", () => {
  const html = render(
    {
      contextUsed: 112,
      contextMax: 200,
      tokens,
      windows: [
        { label: "5h", percent: 1, resetsAt: null },
        { label: "Week", percent: 100, resetsAt: null },
      ],
      costUsd: 1,
      startedAt: new Date(0).toISOString(),
    },
    true,
  );
  assert.equal(html.match(/gap-\(--space-sm\)/g)?.length, 1);
  assert.match(html, /chat-status-meters/);
  assert.doesNotMatch(html, /@5xl\/chat:gap/);
  assert.match(html, /<button[^>]*px-0[^>]*aria-label="Context window/);
  for (const width of ["context", "amount", "weekly", "budget"])
    assert.ok(html.includes("min-w-(--chat-status-" + width + ")"), width);
  assert.match(html, /h-6 min-w-0 shrink-0/);
});
test("values have names and titles, except reset windows which have a single tooltip", () => {
  const html = render(
    {
      contextUsed: 112,
      model: "x",
      effort: "high",
      branch: "feat/a",
      folder: "/work/repo",
      permissionMode: "ask",
      costUsd: 1,
      startedAt: new Date(0).toISOString(),
      windows: [
        { label: "5h", percent: 5, resetsAt: null },
        { label: "Week", percent: 9, resetsAt: "2026-12-21T10:00:00Z" },
      ],
    },
    true,
  );
  for (const name of [
    "Context window",
    "5 hour usage",
    "Cost of this session",
    "Session time",
    "Branch",
    "Folder",
    "Permission mode",
    "Budget",
    "Model",
    "Effort",
  ]) {
    assert.ok(html.includes('title="' + name), name);
    assert.ok(html.includes('aria-label="' + name + ", "), name);
  }
  assert.ok(html.includes('title="Folder, /work/repo"'));
  const weekly = html.match(
    /<span[^>]*aria-label="Weekly usage, Week 9%, Resets [^>]*>/,
  )?.[0];
  assert.ok(weekly);
  assert.doesNotMatch(weekly, /title=/);
});
test("a review budget uses one amount in the row", () => {
  const html = render({ costUsd: 2 }, true);
  assert.match(html, /\$2\.00 of \$5\.00/);
  assert.doesNotMatch(html, /Cost of this session|>\$2\.00<\/span>/);
});

test("token units appear in the row and sheet and in the context name", () => {
  for (const counts of [null, tokens]) {
    const html = render({ contextUsed: 1, tokens: counts });
    assert.match(html, />1 token<\/span>/);
    assert.match(html, /aria-label="Context window, 1 token"/);
  }
  const { items } = statusBarView({
    live: true,
    usage: { ...emptySessionUsage(), contextUsed: 1500000 },
  });
  const sheet = renderToStaticMarkup(
    createElement(SessionValues, { values: items }),
  );
  assert.match(sheet, />Context window<\/dt><dd[^>]*>1.5M tokens<\/dd>/);
});

test("scoped weekly labels reserve space for 100 percent and token counts show their unit", () => {
  const html = render({
    contextUsed: 76000,
    tokens,
    windows: [{ label: "Weekly Team", percent: 2, resetsAt: null }],
  });
  assert.match(html, /min-w-\(--chat-status-weekly\)">76k tokens</);
  assert.match(
    html,
    /Weekly Team <span class="inline-block min-w-\(--chat-status-percent\)">2%<\/span>/,
  );
});

test("phone usage rows show the percentage without repeating the window", () => {
  const windows = [
    { label: "5h", percent: 12, resetsAt: null },
    { label: "Week", percent: 41, resetsAt: null },
    { label: "Weekly Team", percent: 27, resetsAt: null },
  ];
  const { items } = statusBarView({
    live: true,
    usage: { ...emptySessionUsage(), windows },
  });
  const sheet = renderToStaticMarkup(
    createElement(SessionValues, { values: items }),
  );
  assert.match(sheet, />5 hour usage<\/dt><dd[^>]*>12%<\/dd>/);
  assert.match(sheet, />Weekly usage<\/dt><dd[^>]*>41%<\/dd>/);
  assert.match(sheet, />Weekly Team<\/dt><dd[^>]*>27%<\/dd>/);
  const wide = render({ windows });
  assert.match(wide, /title="Weekly Team"/);
  assert.match(wide, /aria-label="Weekly Team, 27%"/);
  assert.match(wide, />5h <span[^>]*>12%</);
  assert.match(wide, />Week <span[^>]*>41%</);
});

test("defaults retain all session value markup and add customization", () => {
  const usage: Partial<SessionUsage> = {
    contextUsed: 20,
    model: "model-x",
    effort: "high",
    costUsd: 1,
    branch: "main",
    folder: "/work",
    permissionMode: "ask",
    startedAt: new Date(0).toISOString(),
    windows: [
      { label: "5h", percent: 1, resetsAt: null },
      { label: "Week", percent: 9, resetsAt: null },
      { label: "Weekly Team", percent: 27, resetsAt: null },
    ],
  };
  const html = render(usage, true);
  const all = STATUS_VALUES.map((value) => value.id);
  assert.equal(
    html,
    withSelection(all, () => render(usage, true)),
  );
  assert.deepEqual(
    [
      ...new Set(
        [...html.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]),
      ),
    ],
    [
      "Context window, 20 tokens",
      "Model, model-x",
      "Effort, high",
      "5 hour usage, 5h 1%",
      "Weekly usage, Week 9%",
      "Weekly Team, 27%",
      "Budget, $2.00 of $5.00",
      "Cost of this session, $1.00",
      "Session time, 1m 1s",
      "Branch, main",
      "Folder, /work",
      "Permission mode, Ask",
      "More session values",
      "Customize status bar",
    ],
  );
  const empty = withSelection([], () => render(usage, true));
  for (const markup of [html, empty])
    assert.match(markup, /aria-label="Customize status bar"/);
  assert.doesNotMatch(empty, /role="group"|More session values|progress/);
});
