import assert from "node:assert/strict";
import { test } from "node:test";
import {
  columnLabelSentence,
  commonSource,
  linearStateMatchesColumn,
} from "./card-marks.js";

const state = (type: string, name: string) => ({ type, name });

test("linearStateMatchesColumn matches the plain pairs", () => {
  assert.equal(
    linearStateMatchesColumn({
      column: "todo",
      linearState: state("unstarted", "Todo"),
    }),
    true,
  );
  assert.equal(
    linearStateMatchesColumn({
      column: "in_progress",
      linearState: state("started", "In Progress"),
    }),
    true,
  );
  assert.equal(
    linearStateMatchesColumn({
      column: "in_review",
      linearState: state("started", "In Review"),
    }),
    true,
  );
  assert.equal(
    linearStateMatchesColumn({
      column: "done",
      linearState: state("completed", "Done"),
    }),
    true,
  );
});

test("linearStateMatchesColumn keeps the chip on a disagreement or no state", () => {
  assert.equal(
    linearStateMatchesColumn({
      column: "needs_input",
      linearState: state("started", "In Progress"),
    }),
    false,
  );
  assert.equal(
    linearStateMatchesColumn({
      column: "in_progress",
      linearState: state("started", "In Review"),
    }),
    false,
  );
  assert.equal(linearStateMatchesColumn({ column: "todo" }), false);
});

test("commonSource returns the source only when every card shares it", () => {
  assert.equal(
    commonSource([{ source: "linear" }, { source: "linear" }, {}]),
    "linear",
  );
  assert.equal(
    commonSource([
      { source: "linear" },
      { source: "local" },
      { source: "review" },
    ]),
    null,
  );
  assert.equal(
    commonSource([
      { source: "linear" },
      { source: "linear" },
      { source: "review" },
    ]),
    null,
  );
  assert.equal(commonSource([]), null);
});

test("columnLabelSentence lowercases after the first letter", () => {
  assert.equal(columnLabelSentence("needs_input"), "Needs input");
  assert.equal(columnLabelSentence("todo"), "To do");
});
