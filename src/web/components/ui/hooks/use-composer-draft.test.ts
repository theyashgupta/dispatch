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

function Editor({
  late,
  parked = false,
  action,
  tick,
}: {
  late?: boolean;
  parked?: boolean;
  action?: "edit" | "send" | "fail" | "type";
  tick?: () => void;
}) {
  const [step, setStep] = useState(late ? 0 : 1);
  const draft = useComposerDraft(id, null, step ? "returned" : null);
  if (step === 0) {
    if (action === "type") draft.edit("just typed");
    else assert.equal(draft.text, "mine");
    setStep(1);
  } else if (step === 1) {
    setStep(2);
  } else if (step === 2 && action && action !== "type") {
    assert.equal(draft.text, "returned");
    draft.edit("revised");
    tick?.();
    if (action !== "edit")
      draft.beginSend("revised", parked)(action === "send");
    setStep(3);
  }
  return draft.text;
}

for (const late of [false, true]) {
  test(`returned text ${late ? "after" : "at"} mount leaves the draft available after sending`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    writeDraft(id, "mine");
    const tick = () => t.mock.timers.tick(250);
    assert.equal(
      renderToStaticMarkup(
        createElement(Editor, { late, action: "edit", tick }),
      ),
      "revised",
    );
    assert.equal(readDraft(id), "mine");
    assert.equal(
      renderToStaticMarkup(createElement(Editor, { late })),
      "returned",
    );
    assert.equal(
      renderToStaticMarkup(
        createElement(Editor, { late, action: "fail", tick }),
      ),
      "revised",
    );
    assert.equal(readDraft(id), "mine");
    assert.equal(
      renderToStaticMarkup(
        createElement(Editor, { late, action: "send", tick }),
      ),
      "mine",
    );
    assert.equal(readDraft(id), "mine");
  });
}

for (const parked of [false, true]) {
  test(`returned text without a draft stays temporary for a ${parked ? "parked" : "normal"} send`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const tick = () => t.mock.timers.tick(250);
    const save = t.mock.method(localStorage, "setItem");
    const remove = t.mock.method(localStorage, "removeItem");
    for (const action of ["fail", "send"] as const) {
      assert.equal(
        renderToStaticMarkup(createElement(Editor, { parked, action, tick })),
        action === "fail" ? "revised" : "",
      );
    }
    assert.equal(save.mock.callCount(), 0);
    assert.equal(remove.mock.callCount(), 0);
  });
}

test("typing before status arrives keeps the new draft", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(
    renderToStaticMarkup(createElement(Editor, { late: true, action: "type" })),
    "just typed",
  );
  t.mock.timers.tick(250);
  assert.equal(readDraft(id), "just typed");
});

test("a finding suggestion fills only an empty draft", () => {
  function Finding() {
    return useComposerDraft(id, preset).text;
  }
  writeDraft(id, "mine");
  assert.equal(renderToStaticMarkup(createElement(Finding)), "mine");
  clearComposerDraft(id);
  assert.equal(renderToStaticMarkup(createElement(Finding)), preset.text);
});

test("typing in the cleared box during a retry starts a new draft", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  function Retry() {
    const draft = useComposerDraft(id, null, "returned");
    const [finish, setFinish] = useState<((ok: boolean) => void) | null>(null);
    if (!finish) {
      const done = draft.beginSend("returned", false);
      setFinish(() => done);
    } else if (draft.text === "") {
      draft.edit("next");
      finish(true);
    }
    return draft.text;
  }
  assert.equal(renderToStaticMarkup(createElement(Retry)), "next");
  t.mock.timers.tick(250);
  assert.equal(readDraft(id), "next");
});
