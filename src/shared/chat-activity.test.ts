import assert from "node:assert/strict";
import { test } from "node:test";
import { activityView, stoppedLabel } from "./chat-activity.js";
import type { SessionActivity } from "./session-activity.js";
import type { ChatEvent } from "./transcript-events.js";

const NOW = Date.parse("2026-01-01T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const user = (at: string): ChatEvent => ({
  id: "u",
  seq: 1,
  type: "user",
  text: "hi",
  at,
});

const LIVE: SessionActivity = {
  at: ago(2000),
  items: [
    {
      kind: "status",
      label: "Effecting",
      detail: "4.7k tokens",
      thinking: true,
    },
    { kind: "model", label: "Advising using Fable 5.2" },
    { kind: "tool", label: "Bash · npm run build", detail: "ok" },
  ],
};

test("the view reads the word, tokens, thinking, models and tool", () => {
  const view = activityView(LIVE, [user(ago(9000))], NOW);
  assert.equal(view.word, "Effecting");
  assert.equal(view.tokens, "4.7k tokens");
  assert.equal(view.thinking, true);
  assert.deepEqual(
    view.models.map((m) => m.label),
    ["Advising using Fable 5.2"],
  );
  assert.equal(view.tool?.label, "Bash · npm run build");
  assert.equal(view.quietMinutes, null);
});

test("with no status item the word is Working", () => {
  assert.equal(activityView(null, [], NOW).word, "Working");
  assert.equal(
    activityView({ at: ago(0), items: [] }, [], NOW).word,
    "Working",
  );
});

test("quiet starts at 5 minutes from the newest of event and activity, minutes round down", () => {
  const events = [user(ago(6 * 60_000))];
  assert.equal(activityView(null, events, NOW).quietMinutes, 6);
  assert.equal(
    activityView({ at: ago(5 * 60_000 + 59_000), items: [] }, events, NOW)
      .quietMinutes,
    5,
  );
  assert.equal(
    activityView({ at: ago(4 * 60_000), items: [] }, events, NOW).quietMinutes,
    null,
  );
  assert.equal(
    activityView(null, [user(ago(299_000))], NOW).quietMinutes,
    null,
  );
});

test("a stopped label shows for attention and error tones only", () => {
  assert.equal(
    stoppedLabel({ label: "Needs input", tone: "attention" }),
    "Needs input",
  );
  assert.equal(
    stoppedLabel({ label: "Session lost", tone: "error" }),
    "Session lost",
  );
  assert.equal(stoppedLabel({ label: "Idle", tone: "muted" }), null);
  assert.equal(stoppedLabel(null), null);
});

test("the last pending parallel tool supplies the missing activity without a second tool name", () => {
  const pending: ChatEvent = {
    id: "b",
    seq: 2,
    type: "tool",
    name: "Bash",
    summary: "Bash Test",
    detail: { kind: "bash", command: "npm test" },
  };
  const events: ChatEvent[] = [
    pending,
    {
      ...pending,
      id: "c",
      seq: 3,
      result: { text: "", isError: false, truncated: false },
    },
  ];
  assert.equal(activityView(null, events, NOW).tool?.label, "Bash npm test");
  assert.equal(
    activityView(LIVE, events, NOW).tool?.label,
    "Bash · npm run build",
  );
  assert.equal(activityView(null, [...events, user(ago(1))], NOW).tool, null);
});
