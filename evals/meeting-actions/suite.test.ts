import assert from "node:assert/strict";
import { test } from "node:test";
import { parseActionItems } from "../../src/server/services/orchestration/meeting-actions.js";
import { loadGoldenSet } from "../framework/golden-set.js";
import { runCases } from "../framework/runner.js";
import {
  GOLDEN_DIR,
  matches,
  meetingCaseSchema,
  promptHash,
  scoreCase,
  type DraftOutput,
  type MeetingCase,
} from "./suite.js";

const item: MeetingCase = {
  id: "mixed/stub",
  path: "mixed",
  source: "hand-written",
  meeting: "Stub sync",
  me: "Wren",
  notes: "Wren: I will send the deck by Friday. Tobin owns the budget.",
  expected: {
    actions: [{ match: "deck|slides", due: "friday" }],
    count: { min: 1, max: 1 },
    mustNot: ["budget"],
  },
};

/**
 * A stub model: it returns fixed raw text, and the real parser reads it.
 */
function stubModel(raw: string): () => Promise<DraftOutput[]> {
  return () => Promise.resolve().then(() => parseActionItems(raw));
}

const SECTION = (key: string, title: string, body: string): string =>
  `## Action item\nkey: ${key}\ntitle: ${title}\n\n${body}\n`;

/**
 * Run one case through the runner with a stub model and score it.
 */
async function scoreWith(raw: string) {
  const [run] = await runCases([item], stubModel(raw));
  return scoreCase(item, run);
}

void test("a correct output passes each exact check", async () => {
  const score = await scoreWith(
    SECTION("send-deck", "Send the **deck** to the team", "> by Friday"),
  );
  assert.equal(score.pass, true);
  assert.deepEqual(score.checks, {
    parse: true,
    count: true,
    owner: true,
    dueDate: true,
    noInvented: true,
  });
});

void test("the action of another person fails count and noInvented", async () => {
  const score = await scoreWith(
    SECTION("send-deck", "Send the deck", "> by Friday") +
      SECTION("own-budget", "Own the budget", "> Tobin owns the budget"),
  );
  assert.equal(score.checks.count, false);
  assert.equal(score.checks.noInvented, false);
  assert.equal(score.checks.owner, true);
});

void test("a missing due date fails only dueDate", async () => {
  const score = await scoreWith(
    SECTION("send-deck", "Send the deck", "> Wren sends it"),
  );
  assert.equal(score.checks.dueDate, false);
  assert.equal(score.checks.owner, true);
  assert.equal(score.pass, false);
});

void test("output with no section fails parse and every other check", async () => {
  const score = await scoreWith("Sure! Here are your items.");
  assert.equal(score.checks.parse, false);
  assert.equal(score.pass, false);
  assert.match(score.error ?? "", /no action item sections/);
});

void test("NO_ACTION_ITEMS passes a case that expects no action", async () => {
  const none: MeetingCase = {
    ...item,
    expected: { actions: [], count: { min: 0, max: 0 }, mustNot: [] },
  };
  const [run] = await runCases([none], stubModel("NO_ACTION_ITEMS"));
  assert.equal(scoreCase(none, run).pass, true);
});

void test("matches takes any alternative and ignores case and emphasis", () => {
  assert.equal(matches("Book the *Room*", "hall|room"), true);
  assert.equal(matches("Book the hall", "room"), false);
});

void test("promptHash is stable and 12 hex characters", () => {
  assert.match(promptHash(), /^[0-9a-f]{12}$/);
  assert.equal(promptHash(), promptHash());
});

void test("the golden set loads, has 30 cases or more and covers both identity branches", () => {
  const set = loadGoldenSet(GOLDEN_DIR, meetingCaseSchema);
  assert.ok(set.cases.length >= 30);
  assert.ok(set.cases.some((c) => c.me === undefined));
  assert.ok(set.cases.some((c) => c.me !== undefined));
  for (const c of set.cases) {
    const { actions, count } = c.expected;
    assert.ok(count.min <= count.max, c.id);
    assert.ok(count.max <= 15, c.id);
    if (c.path !== "over-cap") {
      assert.equal(count.min, actions.length, c.id);
      assert.equal(count.max, actions.length, c.id);
    }
  }
});
