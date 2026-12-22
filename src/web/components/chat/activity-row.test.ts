import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionActivity } from "../../../shared/session-activity.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { ActivityRow } from "./ActivityRow.js";

const recent = () => new Date(Date.now() - 2000).toISOString();
const ACTIVITY = (): SessionActivity => ({
  at: recent(),
  items: [
    {
      kind: "status",
      label: "Effecting",
      detail: "4.7k tokens",
      thinking: true,
    },
    { kind: "model", label: "Advising using Fable 5.2" },
    {
      kind: "tool",
      label: "Build",
      work: { kind: "command", input: "npm run build" },
      detail: "compiling",
    },
  ],
});
const user = (at: string): ChatEvent => ({
  id: "u",
  seq: 1,
  type: "user",
  text: "go",
  at,
});

function html(props: Partial<Parameters<typeof ActivityRow>[0]>) {
  return renderToStaticMarkup(
    createElement(ActivityRow, {
      working: true,
      events: [user(recent())],
      activity: null,
      status: null,
      summary: null,
      ...props,
    }),
  );
}

test("working shows the word, tokens, thinking, model and tool lines", () => {
  const out = html({ activity: ACTIVITY() });
  assert.match(out, /Effecting…/);
  assert.match(out, /4\.7k tokens/);
  assert.match(out, /thinking/);
  assert.match(out, /Advising using Fable 5\.2/);
  assert.match(out, /Running npm run build/);
  assert.match(out, /motion-safe:animate/);
  assert.match(out, /--accent-text/);
  assert.doesNotMatch(out, /no output for/);
});

test("without an activity record the word is Working", () => {
  assert.match(html({}), /Working…/);
});

test("a quiet turn adds the no output note and never says stuck", () => {
  const old = new Date(Date.now() - 7 * 60_000).toISOString();
  const out = html({
    events: [user(old)],
    activity: { at: old, items: [] },
  });
  assert.match(out, /no output for 7 min/);
  assert.doesNotMatch(out, /stuck/i);
});

test("a waiting or failed session shows its state, idle shows nothing", () => {
  const stopped = html({
    working: false,
    status: { label: "Needs input", tone: "attention" },
  });
  assert.match(stopped, /Needs input/);
  assert.doesNotMatch(stopped, /Working/);
  assert.equal(
    html({ working: false, status: { label: "Idle", tone: "muted" } }),
    "",
  );
});

test("a stop state wins over a working flag that has not caught up", () => {
  for (const status of [
    { label: "Permission prompt", tone: "attention" as const },
    { label: "API error", tone: "error" as const },
    { label: "Claude exited", tone: "error" as const },
  ]) {
    const out = html({ working: true, activity: ACTIVITY(), status });
    assert.match(out, new RegExp(status.label));
    assert.doesNotMatch(out, /Effecting|Working/);
  }
});

test("a working subagent with no running turn keeps a spinning row with its summary", () => {
  const out = html({ working: false, summary: "1 agent working" });
  assert.match(out, /1 agent working/);
  assert.match(out, /motion-safe:animate-activity-spin/);
  const stopped = html({
    working: false,
    summary: "1 agent working",
    status: { label: "Needs input", tone: "attention" },
  });
  assert.doesNotMatch(stopped, /animate-activity-spin/);
});
