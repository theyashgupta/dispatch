import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clearComposerDraft, useComposerDraft } from "./use-composer-draft.js";
import { readDraft, writeDraft } from "./composer-drafts.js";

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
test("a stale null leaves the edited draft and merged id intact", () => {
  writeDraft(id, "edited", first.unsentId);
  writeDraft(id, "edited", null);
  assert.equal(render(first), "edited");
  assert.equal(render(retry), "returned\n\nedited");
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
  assert.equal(render({ ...first, preset }), "returned\n\nmine");
  writeDraft(id, "returned\n\nmine", first.unsentId);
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

test("an empty composer uses the stored edit when another tab handled both ids", (t) => {
  writeDraft(id, "returned", first.unsentId);
  writeDraft(id, "edited elsewhere", retry.unsentId);
  t.mock.method(localStorage, "getItem", () => null, { times: 1 });
  assert.equal(render(first), "edited elsewhere");
});

test("matching words do not discard a separately typed draft", () => {
  writeDraft(id, "returned again");
  assert.equal(render(first), "returned\n\nreturned again");
});

test("an older cached return cannot overwrite an edit to the next return", () => {
  writeDraft(id, "returned", first.unsentId);
  writeDraft(id, "edited", retry.unsentId);
  assert.equal(render(first), "edited");
  writeDraft(id, "");
  assert.equal(render(first), "");
});

function AfterSend({ tick, poll }: { tick: () => void; poll: boolean }) {
  const [sent, setSent] = useState(false);
  const returned = sent && poll;
  const draft = useComposerDraft(
    id,
    null,
    returned ? "msg" : null,
    returned ? "message-id" : undefined,
  );
  if (!sent) {
    draft.edit("msg");
    draft.beginSend("msg", false)(true);
    writeDraft(id, "msg", "message-id");
    draft.edit("next");
    tick();
    setSent(true);
  }
  return draft.text;
}

test("a save before this tab polls preserves the return in the box and storage", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const text = renderToStaticMarkup(
    createElement(AfterSend, {
      tick: () => t.mock.timers.tick(250),
      poll: true,
    }),
  );
  assert.equal(text, "msg\n\nnext");
  assert.equal(readDraft(id), "msg\n\nnext");
});

test("closing after the delayed save but before polling keeps both messages", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  renderToStaticMarkup(
    createElement(AfterSend, {
      tick: () => {
        t.mock.timers.tick(249);
        assert.equal(readDraft(id), "msg");
        t.mock.timers.tick(1);
      },
      poll: false,
    }),
  );
  assert.equal(readDraft(id), "msg\n\nnext");
  assert.equal(
    render({ unsent: "msg", unsentId: "message-id" }),
    "msg\n\nnext",
  );
});
