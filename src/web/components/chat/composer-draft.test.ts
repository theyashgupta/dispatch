import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasDraftFilesOrPendingSend,
  openDraft,
  unsentPreset,
} from "./composer-draft.js";

test("composers opened before either send share the window's pending sends", (t) => {
  Object.assign(globalThis, {
    window: { sessionStorage: { getItem: () => null } },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const a = openDraft("a");
  const b = openDraft("b");
  const finishA = a.begin(false, false);
  const finishB = b.begin(false, false);
  assert.ok(openDraft("a").inherited);
  finishA(false);
  assert.ok(!openDraft("a").inherited);
  assert.ok(openDraft("b").inherited);
  finishB(false);
});

test("blocked reads and writes", (t) => {
  Object.assign(globalThis, {
    window: {
      get sessionStorage() {
        throw new Error();
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const draft = openDraft("blocked");
  assert.ok(!draft.initial);
  draft.edit("A");
  draft.begin(false, false)(true);
});

test("full store removes stale entry", (t) => {
  const items = new Map([["dsp.draft.full", "A"]]);
  Object.assign(globalThis, {
    window: {
      sessionStorage: {
        getItem: items.get.bind(items),
        removeItem: items.delete.bind(items),
        setItem() {
          throw new Error();
        },
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const draft = openDraft("full");
  draft.edit("B");
  assert.equal(items.size, 0);
});

test("settlement after another write", (t) => {
  const items = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      sessionStorage: {
        getItem: items.get.bind(items),
        removeItem: items.delete.bind(items),
        setItem: items.set.bind(items),
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const draft = openDraft("chat");
  draft.edit("A");
  const finish = draft.begin(false, false);
  items.set("dsp.draft.chat", "B");
  finish(true);
  assert.ok(openDraft("chat").initial === "B");
});

test("unsentPreset creates a preset only for returned text", () => {
  assert.equal(unsentPreset(null), null);
  assert.deepEqual(unsentPreset("plain"), {
    text: "plain",
    serverUnsent: true,
  });
});

test("unsentPreset preserves the returned lines", () => {
  const text = "first\n\nsecond";
  assert.deepEqual(unsentPreset(text), { text, serverUnsent: true });
});

test("checking a draft for pending sends or returned files is local to a tab and leaves files intact", (t) => {
  const tab = { sessionStorage: { getItem: () => null } };
  Object.assign(globalThis, { window: tab });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const draft = openDraft("new");
  assert.equal(hasDraftFilesOrPendingSend("new"), false);
  const finish = draft.begin(false, false);
  assert.equal(hasDraftFilesOrPendingSend("new"), true);
  assert.equal(hasDraftFilesOrPendingSend("other"), false);
  Object.assign(globalThis, { window: { ...tab } });
  assert.equal(hasDraftFilesOrPendingSend("new"), false);
  Object.assign(globalThis, { window: tab });
  draft.returnFiles([
    {
      id: "1",
      name: "a.txt",
      size: 1,
      kind: "text",
      bytes: new Uint8Array([65]),
      url: null,
    },
  ]);
  finish(false);
  assert.equal(hasDraftFilesOrPendingSend("new"), true);
  assert.equal(openDraft("new").takeFiles().length, 1);
  assert.equal(hasDraftFilesOrPendingSend("new"), false);
});
