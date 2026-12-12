import assert from "node:assert/strict";
import { test } from "node:test";
import { STREAM_ANSWER_MAX } from "./stream-session.js";
import {
  advance,
  ANSWER_TOO_LONG,
  back,
  EMPTY_DRAFT,
  OTHER_FILES_REFUSAL,
  OTHER_LENGTH_REFUSAL,
  otherRefusal,
  panelKey,
  pickOption,
  setOther,
  stepReady,
  stepTooLong,
} from "./question-steps.js";

const db = {
  question: "Which db?",
  options: ["pg", "sqlite"],
  multiSelect: false,
};
const checks = {
  question: "Which checks?",
  options: ["lint", "test", "types"],
  multiSelect: true,
};

test("a single pick replaces the last pick and drops the typed answer", () => {
  const typed = setOther(EMPTY_DRAFT, db, "mysql");
  const picked = pickOption(pickOption(typed, db, "pg"), db, "sqlite");
  assert.deepEqual(picked.picks, { "Which db?": ["sqlite"] });
  assert.deepEqual(picked.others, {});
});

test("a multi pick toggles and keeps the typed answer", () => {
  let draft = setOther(EMPTY_DRAFT, checks, "e2e");
  draft = pickOption(draft, checks, "lint");
  draft = pickOption(draft, checks, "test");
  draft = pickOption(draft, checks, "lint");
  assert.deepEqual(draft.picks, { "Which checks?": ["test"] });
  assert.deepEqual(draft.others, { "Which checks?": "e2e" });
});

test("a typed answer drops a single pick, and blank text clears it", () => {
  const draft = setOther(pickOption(EMPTY_DRAFT, db, "pg"), db, "  mysql ");
  assert.deepEqual(draft.picks, {});
  assert.deepEqual(draft.others, { "Which db?": "mysql" });
  assert.deepEqual(setOther(draft, db, "   ").others, {});
  assert.equal(stepReady(setOther(draft, db, " "), db), false);
});

test("a step moves on only with a pick or a typed answer", () => {
  const questions = [db, checks];
  assert.deepEqual(advance(EMPTY_DRAFT, questions), {
    draft: EMPTY_DRAFT,
    answer: null,
  });
  const first = advance(pickOption(EMPTY_DRAFT, db, "pg"), questions);
  assert.equal(first.draft.step, 1);
  assert.equal(first.answer, null);
  assert.equal(advance(first.draft, questions).draft.step, 1);
  const last = advance(pickOption(first.draft, checks, "types"), questions);
  assert.equal(last.draft.step, 1);
  assert.deepEqual(last.answer, {
    choice: "answer",
    answers: { "Which db?": "pg", "Which checks?": "types" },
  });
  assert.equal(back(last.draft).step, 0);
  assert.equal(back(EMPTY_DRAFT), EMPTY_DRAFT);
});

test("a joined answer over the cap blocks the step and keeps the draft", () => {
  const typed = "x".repeat(STREAM_ANSWER_MAX - 2);
  const draft = setOther(
    pickOption(EMPTY_DRAFT, checks, "lint"),
    checks,
    typed,
  );
  assert.equal(stepReady(draft, checks), true);
  assert.equal(stepTooLong(draft, checks), true);
  assert.deepEqual(advance(draft, [checks]), { draft, answer: null });
  assert.deepEqual(draft.picks, { "Which checks?": ["lint"] });
  assert.equal(draft.others["Which checks?"], typed);
  const fits = setOther(draft, checks, "x".repeat(STREAM_ANSWER_MAX - 6));
  assert.equal(stepTooLong(fits, checks), false);
  assert.deepEqual(advance(fits, [checks]).answer, {
    choice: "answer",
    answers: { "Which checks?": `lint, ${"x".repeat(STREAM_ANSWER_MAX - 6)}` },
  });
  assert.match(ANSWER_TOO_LONG, /2,000/);
});

test("a step outside the questions sends nothing", () => {
  assert.equal(advance({ ...EMPTY_DRAFT, step: 3 }, [db]).answer, null);
  assert.equal(advance(EMPTY_DRAFT, []).answer, null);
});

test("digits pick an option in range, Enter sends, other keys pass", () => {
  assert.deepEqual(panelKey("1", 4), { kind: "pick", index: 0 });
  assert.deepEqual(panelKey("4", 4), { kind: "pick", index: 3 });
  assert.equal(panelKey("5", 4), null);
  assert.equal(panelKey("0", 4), null);
  assert.deepEqual(panelKey("Enter", 2), { kind: "send" });
  assert.equal(panelKey("ArrowDown", 2), null);
  assert.equal(panelKey("a", 2), null);
});

test("the typed answer refuses files and text over the answer cap", () => {
  assert.equal(otherRefusal("yes", 1), OTHER_FILES_REFUSAL);
  assert.equal(
    otherRefusal("x".repeat(STREAM_ANSWER_MAX + 1), 0),
    OTHER_LENGTH_REFUSAL,
  );
  assert.equal(otherRefusal(` ${"x".repeat(STREAM_ANSWER_MAX)} `, 0), null);
  assert.match(OTHER_LENGTH_REFUSAL, /2,000/);
});
