import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { clearComposerDraft, useComposerDraft } from "./use-composer-draft.js";
import { readDraft, writeDraft } from "./composer-drafts.js";

/** A mounted hook lets the save timer, layout cleanup and pagehide use the same storage recorder. */
function composer(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const id = "chat:" + t.name;
  const data = new Map<string, string>();
  const calls: string[] = [];
  function record(key: string, action: string) {
    if (key === "dsp.composer-drafts") calls.push(action);
  }
  const storage = {
    getItem(key: string) {
      record(key, "read");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      record(key, "write");
      data.set(key, value);
    },
    removeItem(key: string) {
      record(key, "remove");
      data.delete(key);
    },
  };
  const document = new EventTarget();
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
  });
  const globals = {
    document,
    window,
    localStorage: storage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const restore: Array<() => void> = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    restore.push(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  t.after(() => {
    act(() => root.unmount());
    for (const reset of restore) reset();
  });
  let draft!: ReturnType<typeof useComposerDraft>;
  function Probe({
    unsent,
    preset,
  }: {
    unsent: string | null;
    preset: { text: string } | null;
  }) {
    draft = useComposerDraft(id, preset, unsent);
    return null;
  }
  return {
    id,
    calls,
    show(unsent: string | null = null, ask?: string) {
      act(() =>
        root.render(
          createElement(Probe, { unsent, preset: ask ? { text: ask } : null }),
        ),
      );
    },
    close() {
      act(() => root.render(null));
    },
    hide() {
      window.dispatchEvent(new Event("pagehide"));
    },
    edit(text: string) {
      act(() => draft.edit(text));
    },
    tick(ms = 250) {
      act(() => t.mock.timers.tick(ms));
    },
    send(keep = false) {
      let finish!: (ok: boolean) => void;
      act(() => {
        finish = draft.beginSend(draft.text, keep);
      });
      return (ok: boolean) => {
        act(() => finish(ok));
      };
    },
    get text() {
      return draft.text;
    },
    get off() {
      return draft.draftsOff;
    },
    get stored() {
      return readDraft(id);
    },
  };
}

test("accepting B after return A removes the saved B across remounts", (t) => {
  const box = composer(t);
  box.show();
  box.edit("B");
  box.tick(249);
  assert.equal(box.stored, "");
  box.tick(1);
  assert.equal(box.stored, "B");
  box.show("A");
  assert.equal(box.text, "B");
  box.send()(true);
  assert.equal(box.text, "");
  assert.equal(box.stored, "");
  box.close();
  box.show();
  assert.equal(box.text, "");
  assert.equal(box.off, true);
});

test("a failed hello returned by the server is removed on accepted retry", (t) => {
  const box = composer(t);
  box.show();
  box.edit("hello");
  box.send()(false);
  assert.equal(box.stored, "hello");
  box.show("hello");
  assert.equal(box.text, "hello");
  box.send()(true);
  assert.equal(box.stored, "");
  assert.equal(box.text, "");
});

test("closing an untouched finding A lets finding B fill the reopened panel", (t) => {
  const box = composer(t);
  box.show(null, "finding A");
  assert.equal(box.text, "finding A");
  box.tick();
  box.hide();
  box.close();
  box.show(null, "finding B");
  assert.equal(box.text, "finding B");
  assert.equal(box.stored, "");
  box.edit("mine");
  box.tick();
  box.close();
  box.show(null, "finding C");
  assert.equal(box.text, "mine");
});

test("a refused untouched suggestion stays out of storage", (t) => {
  const box = composer(t);
  box.show(null, "A");
  box.send()(false);
  box.tick();
  box.hide();
  assert.equal(box.text, "A");
  assert.deepEqual(box.calls, ["read"]);
});

test("a hidden panel can replace its untouched finding without remounting", (t) => {
  const box = composer(t);
  box.show(null, "A");
  box.show();
  box.show(null, "B");
  assert.equal(box.text, "B");
});

test("a return disables storage through timers, pagehide and remounts except for an accepted send", (t) => {
  const box = composer(t);
  box.show();
  box.edit("before pagehide");
  box.hide();
  assert.deepEqual(box.calls, ["read", "read", "write"]);
  box.calls.length = 0;
  box.edit("mine");
  box.tick();
  assert.deepEqual(box.calls, ["read", "write"]);
  box.edit("pending");
  box.calls.length = 0;
  box.show("returned");
  assert.equal(box.text, "pending");
  box.tick();
  box.hide();
  box.close();
  box.show("returned");
  assert.equal(box.text, "returned");
  const fail = box.send();
  box.edit("next");
  box.tick();
  box.hide();
  fail(false);
  assert.equal(box.text, "returned\nnext");
  box.tick();
  box.hide();
  assert.deepEqual(box.calls, []);
  box.send()(true);
  assert.equal(box.text, "");
  assert.deepEqual(box.calls, ["read"]);
  box.calls.length = 0;
  box.show();
  box.edit("temporary");
  box.tick();
  box.hide();
  box.close();
  box.show();
  assert.equal(box.text, "");
  assert.equal(box.off, true);
  assert.deepEqual(box.calls, []);
  assert.equal(box.stored, "mine");
});

for (const keep of [false, true]) {
  test(`matching accepted text is removed even after unmount with keep=${keep}`, (t) => {
    const box = composer(t);
    writeDraft(box.id, "sent");
    box.calls.length = 0;
    box.show("sent");
    const finish = box.send(keep);
    box.close();
    assert.deepEqual(box.calls, []);
    finish(true);
    assert.deepEqual(box.calls, ["read", "remove"]);
    assert.equal(box.stored, "");
  });
}

test("normal sends clear only the matching draft when accepted after unmount", (t) => {
  const box = composer(t);
  box.show();
  box.edit("sent");
  const finish = box.send();
  box.edit("sent");
  box.close();
  assert.equal(box.stored, "sent");
  finish(true);
  assert.equal(box.stored, "");
  box.show();
  box.edit("first");
  const accept = box.send(true);
  box.edit("other");
  box.close();
  accept(true);
  assert.equal(box.stored, "other");
});

test("a failed send settling after a return and unmount leaves storage alone", (t) => {
  const box = composer(t);
  box.show();
  box.edit("sent");
  const fail = box.send();
  box.show("returned");
  box.calls.length = 0;
  box.close();
  fail(false);
  assert.deepEqual(box.calls, []);
});

test("returned text replaces restored drafts and whitespace, with finding presets taking priority", (t) => {
  const box = composer(t);
  writeDraft(box.id, "mine");
  box.show();
  assert.equal(box.text, "mine");
  box.show("returned");
  assert.equal(box.text, "returned");
  box.show("returned", "finding A");
  assert.equal(box.text, "finding A");
  box.show("returned", "finding B");
  assert.equal(box.text, "finding B");
  box.edit("   ");
  box.show("new");
  assert.equal(box.text, "new");
  const finish = box.send();
  box.edit("Interrupted message\nnext");
  finish(true);
  assert.equal(box.text, "Interrupted message\nnext");
  assert.equal(box.stored, "mine");
  act(() => clearComposerDraft(box.id));
  assert.equal(box.stored, "");
});
