import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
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

test("typing before status arrives stays visible without replacing the stored draft", (t) => {
  writeDraft(id, "mine");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(
    renderToStaticMarkup(createElement(Editor, { late: true, action: "type" })),
    "just typed",
  );
  t.mock.timers.tick(250);
  assert.equal(readDraft(id), "mine");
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

function watchStorage(t: TestContext) {
  const read = t.mock.method(localStorage, "getItem");
  const write = t.mock.method(localStorage, "setItem");
  const remove = t.mock.method(localStorage, "removeItem");
  return () => [
    read.mock.callCount(),
    write.mock.callCount(),
    remove.mock.callCount(),
  ];
}

type Outcome = "accepted" | "failed" | "retry" | "stop";
function DuringSend({ outcome, tick }: { outcome: Outcome; tick: () => void }) {
  const [step, setStep] = useState(0);
  const [finish, setFinish] = useState<((ok: boolean) => void) | null>(null);
  const draft = useComposerDraft(id, null, "returned");
  if (step === 0) {
    assert.equal(draft.text, "returned");
    const settle = draft.beginSend(draft.text, false);
    setFinish(() => settle);
    setStep(1);
  } else if (step === 1) {
    assert.equal(draft.text, "");
    draft.edit("next");
    setStep(2);
  } else if (step === 2) {
    assert.equal(draft.text, "next");
    tick();
    if (outcome === "stop") draft.edit("interrupted\n" + draft.text);
    finish?.(outcome === "accepted" || outcome === "stop");
    setStep(3);
  } else if (step === 3 && outcome === "retry") {
    assert.equal(draft.text, "returned\nnext");
    draft.beginSend(draft.text, false)(true);
    setStep(4);
  }
  return draft.text;
}

for (const [outcome, expected] of [
  ["accepted", "next"],
  ["failed", "returned\nnext"],
  ["retry", "mine"],
  ["stop", "interrupted\nnext"],
] as const) {
  test(`typing while returned text is sending keeps the stored draft on ${outcome}`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    writeDraft(id, "mine");
    const calls = watchStorage(t);
    const tick = () => t.mock.timers.tick(250);
    const text = renderToStaticMarkup(
      createElement(DuringSend, { outcome, tick }),
    );
    tick();
    assert.equal(text, expected);
    assert.deepEqual(calls(), [outcome === "retry" ? 1 : 0, 0, 0]);
    assert.equal(readDraft(id), "mine");
  });
}

test("unmounted returned sends never access the store when they settle", (t) => {
  const calls = watchStorage(t);
  const pending: Array<(ok: boolean) => void> = [];
  function Send({ keep }: { keep: boolean }) {
    const draft = useComposerDraft(id, null, "returned");
    const [sent, setSent] = useState(false);
    if (!sent) {
      pending.push(draft.beginSend(draft.text, keep));
      setSent(true);
    }
    return draft.text;
  }
  for (const keep of [true, false])
    for (const ok of [true, false]) {
      renderToStaticMarkup(createElement(Send, { keep }));
      pending.pop()?.(ok);
    }
  assert.deepEqual(calls(), [0, 0, 0]);
});

test("a new finding replaces the untouched suggestion and takes priority over returned text", () => {
  const next = { text: "another finding" };
  function Ask() {
    const [again, setAgain] = useState(false);
    const draft = useComposerDraft(id, again ? next : preset, "returned");
    if (!again) {
      assert.equal(draft.text, preset.text);
      setAgain(true);
    }
    return draft.text;
  }
  assert.equal(renderToStaticMarkup(createElement(Ask)), next.text);
});

test("whitespace leaves room for a late return", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  function Late() {
    const [ready, setReady] = useState(false);
    const draft = useComposerDraft(id, null, ready ? "returned" : null);
    if (!ready) {
      draft.edit("   ");
      setReady(true);
    }
    return draft.text;
  }
  assert.equal(renderToStaticMarkup(createElement(Late)), "returned");
});

test("an unchanged return stays dismissed after acceptance until another value arrives", (t) => {
  writeDraft(id, "mine");
  const calls = watchStorage(t);
  function Poll() {
    const [step, setStep] = useState(0);
    const draft = useComposerDraft(id, null, step < 3 ? "first" : "second");
    if (step === 0) {
      draft.beginSend("first", false)(true);
      setStep(1);
    } else if (step === 1) {
      setStep(2);
    } else if (step === 2) {
      assert.equal(draft.text, "mine");
      assert.equal(draft.inPlay, false);
      setStep(3);
    }
    return draft.text;
  }
  assert.equal(renderToStaticMarkup(createElement(Poll)), "second");
  assert.deepEqual(calls(), [1, 0, 0]);
});
