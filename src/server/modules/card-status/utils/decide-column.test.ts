import test from "node:test";
import assert from "node:assert/strict";
import type { Column } from "../../../../shared/types.js";
import { decideColumn, type SessionFacts } from "./decide-column.js";

const QUIET: SessionFacts = {
  turn: "unknown",
  waits: null,
  word: null,
  pending: null,
  idle: false,
  endedReason: "Turn ended with no known status: built it",
  dispatchWorks: false,
};
const DONE = { kind: "DONE", reason: "built" } as const;
const ASK = { kind: "NEEDS_INPUT", reason: "pick" } as const;
const DIALOG = {
  kind: "dialog",
  reason: "waiting on AskUserQuestion",
} as const;
const SHELL = {
  tasks: [{ id: "t1", type: "shell" }],
  wakes: [],
  receivedAt: "2026-12-01T00:00:00.000Z",
};

const ROWS: {
  name: string;
  column: Column;
  facts: Partial<SessionFacts>;
  result: string | null;
}[] = [
  {
    name: "Dispatch work over a confirmed idle turn",
    column: "needs_input",
    facts: { turn: "ended", idle: true, dispatchWorks: true },
    result: "in_progress dispatch_works",
  },
  {
    name: "Dispatch work on a working card",
    column: "in_progress",
    facts: { turn: "ended", idle: true, dispatchWorks: true },
    result: null,
  },
  {
    name: "a dialog over a running turn",
    column: "in_progress",
    facts: { turn: "running", waits: DIALOG },
    result: "needs_input dialog",
  },
  {
    name: "a supervisor stop",
    column: "agent_done",
    facts: { waits: { kind: "supervisor", reason: "idle twice" } },
    result: "needs_input supervisor",
  },
  {
    name: "a running turn on a finished card",
    column: "agent_done",
    facts: { turn: "running" },
    result: "in_progress turn",
  },
  {
    name: "a running turn on a working card",
    column: "in_progress",
    facts: { turn: "running" },
    result: null,
  },
  {
    name: "a DONE word over pending work",
    column: "in_progress",
    facts: { turn: "ended", word: DONE, pending: SHELL },
    result: "agent_done status_word",
  },
  {
    name: "a NEEDS_INPUT word",
    column: "agent_done",
    facts: { turn: "ended", word: ASK },
    result: "needs_input status_word",
  },
  {
    name: "pending work after a dialog",
    column: "needs_input",
    facts: { turn: "ended", pending: SHELL },
    result: "in_progress pending_work",
  },
  {
    name: "pending work over a confirmed idle turn",
    column: "in_progress",
    facts: { turn: "ended", pending: SHELL, idle: true },
    result: null,
  },
  {
    name: "a confirmed idle turn",
    column: "in_progress",
    facts: { turn: "ended", idle: true },
    result: "needs_input turn_ended",
  },
  {
    name: "a turn end that nothing confirmed",
    column: "in_progress",
    facts: { turn: "ended" },
    result: null,
  },
  {
    name: "no fact",
    column: "needs_input",
    facts: {},
    result: null,
  },
  ...(["in_review", "parked"] as const).flatMap((column) => [
    {
      name: `a prompt on ${column}`,
      column,
      facts: { turn: "prompted" } as const,
      result: "in_progress turn",
    },
    {
      name: `tool output on ${column}`,
      column,
      facts: { turn: "running" } as const,
      result: null,
    },
    {
      name: `a word on ${column}`,
      column,
      facts: { turn: "ended", word: DONE } as const,
      result: "agent_done status_word",
    },
    {
      name: `a confirmed idle turn on ${column}`,
      column,
      facts: { turn: "ended", idle: true } as const,
      result: null,
    },
  ]),
];

for (const row of ROWS) {
  void test(`decideColumn: ${row.name}`, () => {
    const decision = decideColumn(row.column, { ...QUIET, ...row.facts });
    assert.equal(decision && `${decision.column} ${decision.kind}`, row.result);
  });
}

void test("decideColumn gives the reason of the rule that won", () => {
  const reasonOf = (facts: Partial<SessionFacts>) =>
    decideColumn("in_progress", { ...QUIET, ...facts })?.reason;
  assert.equal(reasonOf({ turn: "ended", word: ASK }), "pick");
  assert.equal(
    reasonOf({ turn: "ended", word: { ...ASK, reason: "" } }),
    undefined,
  );
  assert.equal(reasonOf({ waits: DIALOG }), DIALOG.reason);
  assert.equal(reasonOf({ turn: "ended", idle: true }), QUIET.endedReason);
});

const COLUMNS: Column[] = [
  "inbox",
  "todo",
  "in_progress",
  "needs_input",
  "agent_done",
  "in_review",
  "parked",
  "done",
];
const FACTS: SessionFacts[] = (
  ["unknown", "prompted", "running", "ended"] as const
).flatMap((turn) =>
  [null, DIALOG, { kind: "supervisor", reason: "stop" } as const].flatMap(
    (waits) =>
      [null, ASK, DONE].flatMap((word) =>
        [null, SHELL].flatMap((pending) =>
          [false, true].flatMap((idle) =>
            [false, true].map((dispatchWorks) => ({
              ...QUIET,
              turn,
              waits,
              word,
              pending,
              idle,
              dispatchWorks,
            })),
          ),
        ),
      ),
  ),
);

void test("no combination of facts breaks the rule of In Progress", () => {
  for (const column of COLUMNS) {
    for (const facts of FACTS) {
      const decision = decideColumn(column, facts);
      const label = `${column} ${JSON.stringify(facts)}`;
      const turnRuns = facts.turn === "prompted" || facts.turn === "running";
      if (["todo", "inbox", "done"].includes(column))
        assert.equal(decision, null, label);
      if (decision?.column === "in_progress") {
        assert.notEqual(column, "in_progress", label);
        assert.ok(
          turnRuns || facts.pending !== null || facts.dispatchWorks,
          label,
        );
      }
      if (decision?.column === "needs_input" && turnRuns)
        assert.ok(facts.waits !== null, label);
      if (decision?.column === "agent_done")
        assert.equal(facts.word?.kind, "DONE", label);
    }
  }
});
