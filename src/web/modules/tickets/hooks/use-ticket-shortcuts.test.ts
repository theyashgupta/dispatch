import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { shortcutClaimed } from "@/components/ui/hooks/use-shortcuts";
import { useTicketShortcuts } from "./use-ticket-shortcuts.js";

test("the ticket list claims e only while mounted", (t) => {
  function Probe() {
    useTicketShortcuts({
      scopeId: "tickets",
      rows: [],
      cursor: undefined,
      onCursorChange: () => undefined,
      onSelect: () => undefined,
      onDone: () => undefined,
    });
    return null;
  }

  const document = Object.assign(new EventTarget(), {
    getElementById: () => null,
    querySelector: () => null,
  });
  const globals = {
    document,
    window: Object.assign(new EventTarget(), {
      document,
      HTMLIFrameElement: class {},
    }),
    HTMLElement: class {},
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  Object.assign(globalThis, globals);
  t.after(() => {
    for (const name of Object.keys(globals))
      Reflect.deleteProperty(globalThis, name);
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  const claims: boolean[] = [];
  window.addEventListener("keydown", (event) => {
    claims.push(shortcutClaimed(event));
  });
  const press = () =>
    window.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), { key: "e" }),
    );
  try {
    act(() => root.render(createElement(Probe)));
    assert.equal(press(), false);
    assert.deepEqual(claims, [true]);
  } finally {
    act(() => root.unmount());
  }
  assert.equal(press(), true);
  assert.deepEqual(claims, [true, false]);
});
