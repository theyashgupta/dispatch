import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import { readDraft, writeDraft, removeDraft } from "./composer-drafts.js";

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
  for (let i = 0; i < 11; i++) writeDraft("s" + String(i), "a".repeat(20001));
  assert.equal(readDraft("s0"), "");
  assert.equal(readDraft("s1").length, 20000);
  assert.equal(readDraft("s10").length, 20000);
});
test("discard corrupt maps including invalid entries", () => {
  const data = storage();
  for (const value of [
    "{",
    "null",
    JSON.stringify({ a: { text: "x".repeat(20001), at: 1 } }),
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
