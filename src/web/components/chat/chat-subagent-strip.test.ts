import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskEvent } from "../../../shared/subagents.js";
import { ChatSubagentStrip, StripAgent } from "./ChatSubagentStrip.js";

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
  assert.ok(running.includes(event.detail.description));
  assert.match(running, /truncate/);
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
