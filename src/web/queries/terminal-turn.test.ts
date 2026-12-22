import assert from "node:assert/strict";
import { test } from "node:test";
import { terminalTurn } from "./terminal-turn.js";

const end = "2026-01-01T00:00:00.000Z";
const summary = {
  id: "active",
  active: true,
  lost: false,
  ordinal: 1,
  createdAt: end,
  updatedAt: end,
};
const card = { activeSessionId: "active", state: "working" } as const;

test("only the active session can end the working line", () => {
  assert.equal(terminalTurn(card).running, true);
  assert.equal(terminalTurn({ ...card, state: "idle" }).running, false);
  assert.equal(
    terminalTurn({
      ...card,
      sessionSummaries: [
        { ...summary, id: "other", active: false, turnEndedAt: end },
        summary,
      ],
    }).running,
    true,
  );
});

test("the working line follows the session through a queued turn", () => {
  for (const [event, turnEndedAt, running] of [
    ["prompt", undefined, true],
    ["thinking", undefined, true],
    ["tool start", undefined, true],
    ["tool end", undefined, true],
    ["background shell", undefined, true],
    ["subagent stop", undefined, true],
    ["answer", end, false],
    ["queued prompt", undefined, true],
    ["question", end, false],
    ["prompt", undefined, true],
    ["failure", end, false],
    ["prompt", undefined, true],
    ["user stop", end, false],
  ] as const) {
    assert.equal(
      terminalTurn({ ...card, sessionSummaries: [{ ...summary, turnEndedAt }] })
        .running,
      running,
      event,
    );
  }
});

test("idle terminal work can start after the previous stop", () => {
  const idle = {
    ...card,
    state: "idle" as const,
    sessionSummaries: [{ ...summary, turnEndedAt: end }],
  };
  const event = {
    type: "thinking" as const,
    id: "t",
    seq: 1,
    text: "",
    at: "2026-01-01T00:00:01Z",
  };
  assert.equal(terminalTurn(idle, [event]).running, true);
  assert.equal(terminalTurn(idle, [{ ...event, at: end }]).running, false);
});

test("an idle terminal recognizes a new tool before and after its first recorded stop", () => {
  const idle = { ...card, state: "idle" as const };
  const pending = {
    id: "read",
    type: "tool" as const,
    seq: 1,
    at: "2026-01-01T00:00:01Z",
    name: "Read",
    summary: "Read a",
    detail: { kind: "read" as const, path: "a" },
  };
  assert.equal(terminalTurn(idle, [pending]).running, true);
  assert.equal(
    terminalTurn(
      { ...idle, sessionSummaries: [{ ...summary, turnEndedAt: end }] },
      [pending],
    ).running,
    true,
  );
});
