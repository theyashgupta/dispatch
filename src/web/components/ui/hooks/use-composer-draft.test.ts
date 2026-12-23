import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clearComposerDraft, useComposerDraft } from "./use-composer-draft.js";
import { writeDraft } from "./composer-drafts.js";

function Editor({ id }: { id?: string }) {
  return useComposerDraft(id, { text: "preset" }).text;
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
    clearComposerDraft("chat:1");
    assert.equal(render("chat:1"), "preset");
    assert.equal(render("review:1"), "review");
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
