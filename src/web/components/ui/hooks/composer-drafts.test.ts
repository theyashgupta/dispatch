import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import {
  readDraft,
  readDraftEntry,
  writeDraft,
  removeDraft,
} from "./composer-drafts.js";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else Reflect.deleteProperty(globalThis, "localStorage");
});
function storage() {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
  return data;
}
test("limit count and evict least recently written drafts first", (t) => {
  storage();
  let at = 1;
  t.mock.method(Date, "now", () => at++);
  for (let i = 0; i < 50; i++) writeDraft(String(i), "a");
  writeDraft("0", "updated");
  writeDraft("extra", "b");
  assert.equal(readDraft("1"), "");
  assert.equal(readDraft("0"), "updated");
  removeDraft("0");
  assert.equal(readDraft("0"), "");
  assert.equal(readDraft("2"), "a");
});
test("cut each draft and enforce total text limit", () => {
  storage();
  for (let i = 0; i < 3; i++) writeDraft("s" + String(i), "a".repeat(100001));
  assert.equal(readDraft("s0"), "");
  assert.equal(readDraft("s1").length, 100000);
  assert.equal(readDraft("s2").length, 100000);
});
test("discard corrupt maps including invalid entries", () => {
  const data = storage();
  for (const value of [
    "{",
    "null",
    JSON.stringify({ a: { text: "x".repeat(100001), at: 1 } }),
    JSON.stringify({ a: { text: "x", at: 1, attachments: [] } }),
    "[]",
    "1",
    '{"a":null}',
    '{"a":{"text":1,"at":1}}',
    '{"a":{"text":"x","at":"now"}}',
  ]) {
    data.set("dsp.composer-drafts", value);
    assert.equal(readDraft("a"), "");
    assert.equal(data.size, 0);
  }
});
test("missing or denied storage and quota failures are harmless", () => {
  Reflect.deleteProperty(globalThis, "localStorage");
  assert.equal(readDraft("a"), "");
  writeDraft("a", "x");
  removeDraft("a");
  storage();
  localStorage.setItem = () => {
    throw new Error("full");
  };
  writeDraft("a", "x");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("denied");
    },
  });
  assert.equal(readDraft("a"), "");
  removeDraft("a");
});

test("repair only the invalid entries and keep the other sessions", () => {
  const data = storage();
  const good = { text: "in progress", at: 3 };
  data.set(
    "dsp.composer-drafts",
    JSON.stringify({ a: good, b: { at: 2 }, c: good }),
  );
  assert.equal(readDraft("a"), good.text);
  assert.equal(readDraft("b"), "");
  assert.deepEqual(JSON.parse(data.get("dsp.composer-drafts") ?? "null"), {
    a: good,
    c: good,
  });
});

test("a returned message marker survives edits, empty text and loading, null and stale writes until deletion", () => {
  const data = storage();
  const id = "chat:a";
  writeDraft(id, "returned\nmine", "return-1");
  const marker = readDraftEntry(id)?.marker;
  assert.equal(marker, "return-1");
  writeDraft(id, "revised");
  assert.equal(readDraft(id), "revised");
  writeDraft(id, "", undefined);
  const raw = data.get("dsp.composer-drafts");
  assert.ok(raw);
  assert.doesNotMatch(raw, /returned/);
  assert.equal(readDraftEntry(id)?.marker, marker);
  writeDraft(id, "new");
  writeDraft(id, "new", null);
  assert.equal(readDraftEntry(id)?.marker, marker);
  assert.equal(readDraft(id), "new");
  writeDraft(id, "", "return-1");
  removeDraft(id);
  assert.equal(data.size, 0);
});

test("empty drafts with a return marker share the session limit", () => {
  storage();
  for (let i = 0; i < 51; i++) writeDraft("s" + String(i), "", "return-1");
  assert.equal(readDraftEntry("s0"), undefined);
  assert.ok(readDraftEntry("s1")?.marker);
  assert.ok(readDraftEntry("s50")?.marker);
});

test("remember ten distinct return ids including the latest across edits", () => {
  storage();
  for (let n = 0; n < 12; n++) writeDraft("a", "message", "r" + String(n));
  writeDraft("a", "", "r5");
  writeDraft("a", "edited");
  const saved = readDraftEntry("a");
  assert.equal(saved?.marker, "r11");
  assert.deepEqual(saved?.previousMarkers, [
    "r10",
    "r9",
    "r8",
    "r7",
    "r6",
    "r5",
    "r4",
    "r3",
    "r2",
  ]);
});

test("only a writer that handled the return can replace it", () => {
  storage();
  writeDraft("a", "msg", "returned");
  writeDraft("a", "next", undefined, {});
  assert.equal(readDraft("a"), "msg\n\nnext");
  writeDraft("a", "edited", undefined, { marker: "returned" });
  assert.equal(readDraft("a"), "edited");
});
