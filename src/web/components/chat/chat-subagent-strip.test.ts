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
  assert.match(html, /1 agent running/);
  assert.doesNotMatch(html, /Read the patch/);
  assert.match(render([event], false), /1 failed/);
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
  assert.match(running, /Running/);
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
  assert.match(done, /Finished/);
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
  assert.match(closed, /12 agents running/);
  assert.doesNotMatch(closed, /Check file/);
  const html = openList(
    agents,
    10000,
    agents.map((agent) => agent.id),
  );
  assert.match(html, /class="[^"]*max-h-\d+[^"]*overflow-y-auto[^"]*"/);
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
    /2 agents running[\s\S]*>Check file 1<[\s\S]*>Running<[\s\S]*>Check file 2</,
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
    /1 agent running[\s\S]*>Check file 1<[\s\S]*>Finished<[\s\S]*>Check file 2<[\s\S]*>Running</,
  );
  const expired = openList([done, second], 15000, order);
  assert.doesNotMatch(expired, /Check file 1|Finished/);
  assert.match(expired, />Check file 2</);
});
