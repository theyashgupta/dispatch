import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_MARKER_PREFIX } from "../../../shared/marker-key.js";
import { markerKey, parseLastMarker, sameMarkerKey } from "./parse.js";

const BUILT = { kind: "DONE", reason: "built the list" };

void test("parseLastMarker reads the two words with markdown wrappers, in any case and with a colon", () => {
  for (const line of [
    "DISPATCH_STATUS: DONE - built the list",
    `DISPATCH_STATUS: DONE ${String.fromCharCode(0x2014)} built the list`,
    "**DISPATCH_STATUS: DONE - built the list**",
    "DISPATCH_STATUS: **DONE** - built the list",
    "**DISPATCH_STATUS: DONE** - built the list",
    "**DISPATCH_STATUS:** DONE - built the list",
    "**DISPATCH_STATUS: DONE:** built the list",
    "`DISPATCH_STATUS: DONE - built the list`",
    "_DISPATCH_STATUS: DONE - built the list_",
    "⏺ **DISPATCH_STATUS: DONE - built the list**",
    "dispatch_status: done - built the list",
    "DISPATCH_STATUS: DONE: built the list",
  ]) {
    assert.deepEqual(parseLastMarker(`Text.\n${line}`), BUILT, line);
  }
  assert.deepEqual(parseLastMarker("**DISPATCH_STATUS: NEEDS_INPUT**"), {
    kind: "NEEDS_INPUT",
    reason: "",
  });
});

void test("parseLastMarker drops another word, a longer word, a quoted line and a broken token", () => {
  for (const line of [
    "DISPATCH_STATUS: WORKING - on the list",
    "DISPATCH_STATUS: FIXES PUSHED - round two",
    "DISPATCH_STATUS: DONEISH - x",
    "DISPATCH_STATUS: DONE_X",
    "DISPATCH_STATUS: DONE and dusted",
    "The last line is DISPATCH_STATUS: DONE - x",
    "> DISPATCH_STATUS: DONE - x",
    "DISPATCH_STATUS DONE - x",
  ]) {
    assert.equal(parseLastMarker(line), null, line);
  }
});

void test("parseLastMarker keeps the last match, the wrapped reason and the placeholder guard", () => {
  assert.deepEqual(
    parseLastMarker(
      "DISPATCH_STATUS: NEEDS_INPUT - pick\n**DISPATCH_STATUS: DONE - built\n  the list**\n\nmore",
    ),
    BUILT,
  );
  for (const line of [
    "DISPATCH_STATUS: DONE - <one-line summary>",
    "**DISPATCH_STATUS: NEEDS_INPUT** - <one-line reason>",
    "`DISPATCH_STATUS: DONE:` <one-line summary>",
  ]) {
    assert.equal(parseLastMarker(line), null, line);
  }
});

void test("the key of a markdown hook line and of its rendered pane line are the same marker", () => {
  const hook = parseLastMarker(
    "**DISPATCH_STATUS: DONE - built `list.ts` and *tests***",
  );
  const pane = parseLastMarker(
    "⏺ DISPATCH_STATUS: DONE - built list.ts and tests",
  );
  assert.ok(hook && pane);
  assert.equal(sameMarkerKey(markerKey(pane), markerKey(hook)), true);
  assert.equal(sameMarkerKey(markerKey(hook), markerKey(pane)), true);
  assert.equal(sameMarkerKey("DONE built", "NEEDS_INPUT built"), false);
});

const TABS = "\t".repeat(50_000);
const BUDGET_MS = 100;

void test("parseLastMarker cleans a reason with a long tab run inside it in linear time", () => {
  const start = performance.now();
  const marker = parseLastMarker(`DISPATCH_STATUS: DONE - x${TABS}y`);
  const elapsed = performance.now() - start;
  assert.deepEqual(marker, { kind: "DONE", reason: `x${TABS}y` });
  assert.ok(elapsed < BUDGET_MS);
});

void test("parseLastMarker matches a marker line with a long tab run and a carriage return in linear time", () => {
  const start = performance.now();
  const marker = parseLastMarker(`DISPATCH_STATUS: DONE - a${TABS}\rb`);
  const elapsed = performance.now() - start;
  assert.equal(marker?.kind, "DONE");
  assert.ok(marker?.reason.startsWith("a"));
  assert.ok(marker?.reason.endsWith("b"));
  assert.ok(elapsed < BUDGET_MS);
});

void test("parseLastMarker tests a continuation line with a long tab run and a carriage return in linear time", () => {
  const start = performance.now();
  const marker = parseLastMarker(
    `DISPATCH_STATUS: NEEDS_INPUT - first\nDISPATCH_STATUS: DONE - a${TABS}\rb`,
  );
  const elapsed = performance.now() - start;
  assert.equal(marker?.kind, "DONE");
  assert.ok(elapsed < BUDGET_MS);
});

void test("no printed status line gives the key of a permission dialog", () => {
  for (const printed of [
    "DISPATCH_STATUS: NEEDS_INPUT - permission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT -\npermission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \n  permission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \\npermission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \r\npermission dialog 1",
  ]) {
    const marker = parseLastMarker(printed);
    assert.ok(marker, printed);
    const key = markerKey(marker);
    assert.match(key, /permission dialog 1$/);
    assert.equal(key.startsWith(PERMISSION_MARKER_PREFIX), false, printed);
  }
});
