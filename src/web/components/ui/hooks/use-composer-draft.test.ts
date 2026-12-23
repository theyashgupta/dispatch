import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clearComposerDraft, useComposerDraft } from "./use-composer-draft.js";
import { writeDraft } from "./composer-drafts.js";

const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
beforeEach(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
});
afterEach(() => {
  if (previous) Object.defineProperty(globalThis, "localStorage", previous);
  else Reflect.deleteProperty(globalThis, "localStorage");
});
const id = "chat:1";
const preset = { text: "Ask about finding" };
interface Props {
  id?: string;
  unsent?: string | null;
  unsentId?: string;
  preset?: { text: string };
}
function Editor(props: Props) {
  return useComposerDraft(
    props.id,
    props.preset ?? null,
    props.unsent,
    props.unsentId,
  ).text;
}
function render(props: Props) {
  return renderToStaticMarkup(createElement(Editor, { id, ...props }));
}
const first = { unsent: "returned", unsentId: "first" };
const retry = { ...first, unsentId: "retry" };
test("another failure returns identical text again after a send and remount", () => {
  writeDraft(id, "", first.unsentId);
  assert.equal(render(retry), "returned");
  assert.equal(render(first), "");
});
test("an empty draft with a merged id accepts a finding preset after remount", () => {
  writeDraft(id, "", first.unsentId);
  assert.equal(render({ ...first, preset }), preset.text);
  writeDraft(id, "mine");
  assert.equal(render({ ...first, preset }), "mine");
});
test("a failed retry that already restored the text only takes the new id", () => {
  for (const text of ["returned", "returned\nmore"]) {
    writeDraft(id, text, first.unsentId);
    assert.equal(render(retry), text);
  }
});
test("a stale null leaves the edited draft and merged id intact", () => {
  writeDraft(id, "edited", first.unsentId);
  writeDraft(id, "edited", null);
  assert.equal(render(first), "edited");
  assert.equal(render(retry), "returned\nedited");
});
test("old servers fill only empty composers", () => {
  writeDraft(id, "mine");
  assert.equal(render({ unsent: "returned" }), "mine");
  clearComposerDraft(id);
  assert.equal(render({ unsent: "returned" }), "returned");
});
test("returned text merges with the right session once and deletion resets it", () => {
  writeDraft(id, "mine");
  writeDraft("review:1", "review");
  assert.equal(render({ ...first, preset }), "returned\nmine");
  writeDraft(id, "returned\nmine", first.unsentId);
  writeDraft(id, "edited");
  assert.equal(render(first), "edited");
  writeDraft(id, "");
  assert.equal(render(first), "");
  writeDraft(id, "new");
  assert.equal(render(first), "new");
  clearComposerDraft(id);
  assert.equal(render(first), "returned");
  assert.equal(render({ preset }), preset.text);
  assert.equal(render({ id: undefined, preset }), preset.text);
  assert.equal(render({ id: "review:1", preset }), "review");
});

test("a return already merged between mount and the poll uses the other tab's edit", (t) => {
  writeDraft(id, "edited elsewhere", first.unsentId);
  t.mock.method(localStorage, "getItem", () => null, { times: 1 });
  assert.equal(render(first), "edited elsewhere");
});

test("an older cached return cannot overwrite an edit to the next return", () => {
  writeDraft(id, "returned", first.unsentId);
  writeDraft(id, "edited", retry.unsentId);
  assert.equal(render(first), "edited");
  writeDraft(id, "");
  assert.equal(render(first), "");
});

function AfterSend({ local, other }: { local: string; other: string }) {
  const [poll, setPoll] = useState(false);
  const draft = useComposerDraft(
    id,
    null,
    poll ? first.unsent : null,
    poll ? first.unsentId : undefined,
  );
  if (!poll) {
    draft.beginSend(first.unsent, false)(true);
    if (local) draft.edit(local);
    writeDraft(id, other, first.unsentId);
    setPoll(true);
  }
  return draft.text;
}

for (const [local, other, expected] of [
  ["", "returned", "returned"],
  ["next", "returned", "returned\nnext"],
  ["next", "returned\nnext", "returned\nnext"],
  ["next", "edited", "edited\nnext"],
  ["returned\nnext", "returned", "returned\nnext"],
  ["next", "", "next"],
  ["", "", ""],
]) {
  test(`after a send, local "${local}" and the other tab's "${other}" reconcile once`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    assert.equal(
      renderToStaticMarkup(createElement(AfterSend, { local, other })),
      expected,
    );
  });
}
