import test from "node:test";
import assert from "node:assert/strict";
import { endedReason } from "./ended-reason.js";

const LEAD = "Turn ended with no known status";

void test("endedReason joins the last non-empty lines and collapses the whitespace", () => {
  assert.equal(
    endedReason("I changed  two files.\n\n  Both\tpass.\n"),
    `${LEAD}: I changed two files. Both pass.`,
  );
  assert.equal(endedReason(undefined), LEAD);
  assert.equal(endedReason(" \n\n"), LEAD);
});

void test("endedReason keeps at most 200 characters of text, whole lines first", () => {
  const last = "b".repeat(150);
  assert.equal(
    endedReason(`${"a".repeat(60)}\nmid\n${last}`),
    `${LEAD}: mid ${last}`,
  );
  const cut = endedReason("c".repeat(300));
  assert.equal(cut.length, `${LEAD}: `.length + 200);
  assert.ok(cut.endsWith("c…"));
});

void test("endedReason shows an unknown status word with its text", () => {
  assert.equal(
    endedReason(
      "All pushed.\n**DISPATCH_STATUS: FIXES PUSHED - round two**\nBye.",
    ),
    `${LEAD}: FIXES PUSHED - round two`,
  );
  assert.equal(
    endedReason("DISPATCH_STATUS: DONE - <one-line summary>"),
    `${LEAD}: DISPATCH_STATUS: DONE - <one-line summary>`,
  );
});
