import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { subagentStrip, type TaskEvent } from "../../../shared/subagents.js";
import {
  ChatSubagentStrip,
  StripAgent,
  StripList,
} from "./ChatSubagentStrip.js";

const event: TaskEvent = {
  id: "a",
  seq: 1,
  type: "tool",
  name: "Agent",
  summary: "Review",
  detail: {
    kind: "task",
    description: "Review".repeat(100),
    prompt: "Read the patch",
  },
};

function render(events: TaskEvent[], live = true) {
  return renderToStaticMarkup(
    createElement(ChatSubagentStrip, { events, live }),
  );
}

test("the strip is absent without agents and initially collapsed on reload", () => {
  assert.equal(render([]), "");
  const html = render([event]);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /1 subagent · 1 working/);
  assert.doesNotMatch(html, /Read the patch/);
  assert.equal(render([event], false), "");
});

test("a dead reload only shows failures recorded in the transcript", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 12000 });
  const failed = {
    ...event,
    id: "b",
    seq: 2,
    result: {
      text: "Failed",
      isError: true,
      truncated: false,
      at: new Date(10000).toISOString(),
    },
  };
  const html = render([event, failed], false);
  assert.match(html, /1 subagent · 1 failed/);
  assert.doesNotMatch(html, /2 subagents/);
});

test("an open agent truncates a long name, omits unknown time and shows the result on completion", () => {
  const row = (call: TaskEvent) =>
    renderToStaticMarkup(
      createElement(StripAgent, {
        event: call,
        state: call.result ? "done" : "running",
        now: 9000,
        open: true,
        onOpenChange: () => undefined,
      }),
    );
  const running = row(event);
  const button = running.match(/<button[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.ok(button);
  assert.ok(button.includes('title="' + event.detail.description + '"'));
  assert.ok(button.includes('truncate">' + event.detail.description + "<"));
  assert.match(
    running,
    /<span class="[^"]*text-muted-foreground[^"]*">working</,
  );
  assert.match(button, /data-\[state=open\]:bg-accent/);
  assert.match(button, /hover:bg-transparent/);
  assert.match(running, /animate-spin/);
  assert.doesNotMatch(running, /lucide-bot/);
  assert.match(running, /group-hover\/row:opacity-100/);
  assert.match(running, /group-focus-visible\/row:opacity-100/);
  assert.doesNotMatch(running, /group-data-\[state=open\]\/row:opacity-100/);
  assert.doesNotMatch(running, /tabular-nums/);
  assert.match(running, /Read the patch/);
  const done = row({
    ...event,
    at: new Date(0).toISOString(),
    result: {
      text: "**Passed**",
      truncated: false,
      isError: false,
      at: new Date(5000).toISOString(),
    },
  });
  assert.match(done, />done</);
  assert.match(done, /lucide-check/);
  assert.match(done, />5s</);
  assert.match(done, /Read the patch/);
  assert.match(done, /<strong>Passed<\/strong>/);
});

const agents = Array.from({ length: 12 }, (_, index): TaskEvent => ({
  ...event,
  seq: index + 1,
  id: String(index + 1),
  detail: { ...event.detail, description: "Check file " + String(index + 1) },
}));

function openList(events: TaskEvent[], now: number, order: readonly string[]) {
  const strip = subagentStrip(events, true, now);
  assert.ok(strip);
  return renderToStaticMarkup(
    createElement(StripList, {
      strip,
      now,
      openOrder: order,
      onOpenChange: () => undefined,
    }),
  );
}

test("twelve agents share a collapsed count and a bounded scrolling list", () => {
  const closed = render(agents);
  assert.match(closed, /12 subagents · 12 working/);
  assert.doesNotMatch(closed, /Check file/);
  const html = openList(
    agents,
    10000,
    agents.map((agent) => agent.id),
  );
  assert.match(html, /class="[^"]*max-h-\d+[^"]*overflow-y-auto[^"]*"/);
  assert.match(html, /border-t border-border/);
  assert.match(html, />6 more</);
  assert.doesNotMatch(
    openList(
      agents.slice(0, 6),
      10000,
      agents.slice(0, 6).map((agent) => agent.id),
    ),
    / more</,
  );
  assert.equal(html.match(/aria-expanded="false"/g)?.length, 12);
  for (const agent of agents)
    assert.ok(html.includes(">" + agent.detail.description + "<"));
});

test("an open list keeps a finished row in place until its five seconds expire", () => {
  const [first, second] = agents;
  const order = [first.id, second.id];
  const before = openList([first, second], 9000, order);
  assert.match(
    before,
    /2 subagents · 2 working[\s\S]*>Check file 1<[\s\S]*>working<[\s\S]*>Check file 2</,
  );
  const done = {
    ...first,
    result: {
      text: "Passed",
      isError: false,
      truncated: false,
      at: new Date(10000).toISOString(),
    },
  };
  const after = openList([done, second], 14999, order);
  assert.match(
    after,
    /2 subagents · 1 working · 1 done[\s\S]*>Check file 1<[\s\S]*>done<[\s\S]*>Check file 2<[\s\S]*>working</,
  );
  const expired = openList([done, second], 15000, order);
  assert.doesNotMatch(expired, /Check file 1|done/);
  assert.match(expired, />Check file 2</);
});

test("the card keeps its header chevron visible when closed and open", () => {
  for (const html of [render([event]), openList([event], 10000, [event.id])]) {
    assert.match(html, /rounded-2xl border border-border bg-card/);
    const header = html.split("</button>")[0];
    assert.doesNotMatch(header, /\btruncate\b/);
    assert.match(header, /title="1 subagent · 1 working"/);
    assert.match(header, /min-h-8/);
    assert.match(header, /items-start/);
    assert.match(header, /lucide-chevron-right/);
    assert.match(header, /motion-safe:transition/);
    assert.match(header, /rotate-90/);
    assert.doesNotMatch(header, /opacity-0/);
  }
});

test("an ended group uses the users icon and marks the failed row with an X", () => {
  const events = agents.slice(0, 3).map((agent, i) => ({
    ...agent,
    result: {
      at: new Date(9000).toISOString(),
      text: "Result",
      isError: i === 2,
      truncated: false,
    },
  }));
  const html = openList(
    events,
    10000,
    events.map((agent) => agent.id),
  );
  assert.match(html, /3 subagents · 2 done · 1 failed/);
  assert.match(html, /lucide-users/);
  assert.match(html, /lucide-x[\s\S]*>failed</);
  assert.match(html, /<span class="[^"]*text-destructive-text[^"]*">failed</);
  assert.doesNotMatch(html, /animate-spin/);
});
