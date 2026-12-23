import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clearComposerDraft, useComposerDraft } from "./use-composer-draft.js";
import { writeDraft } from "./composer-drafts.js";

const preset = { text: "preset" };
function Editor({ id, unsent }: { id?: string; unsent?: string }) {
  return useComposerDraft(id, preset, unsent).text;
}

test("a saved draft wins over a preset only for its own session", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
  try {
    writeDraft("chat:1", "mine");
    writeDraft("review:1", "review");
    const render = (id?: string) =>
      renderToStaticMarkup(createElement(Editor, { id }));
    assert.equal(render("chat:1"), "mine");
    assert.equal(render(), "preset");
    assert.equal(render("other"), "preset");
    const returned = (unsent: string) =>
      renderToStaticMarkup(createElement(Editor, { id: "chat:1", unsent }));
    assert.equal(returned("returned"), "returned\nmine");
    writeDraft("chat:1", "returned\nmine", "returned");
    assert.equal(returned("returned"), "returned\nmine");
    writeDraft("chat:1", "edited");
    assert.equal(returned("returned"), "edited");
    assert.equal(returned("different"), "different\nedited");
    writeDraft("chat:1", "");
    assert.equal(returned("returned"), "");
    writeDraft("chat:1", "new");
    assert.equal(returned("returned"), "new");
    writeDraft("chat:1", "new", null);
    assert.equal(returned("returned"), "returned\nnew");
    writeDraft("chat:1", "", "returned");
    clearComposerDraft("chat:1");
    assert.equal(returned("returned"), "returned");
    assert.equal(render("chat:1"), "preset");
    assert.equal(render("review:1"), "review");
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
