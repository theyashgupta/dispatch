import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
  type ComponentProps,
  type RefObject,
} from "react";
import { createRoot } from "react-dom/client";
import { restoreDraft, unsentPreset } from "./composer-draft.js";
import { ChatComposer } from "./ChatComposer.js";

type Input = {
  value: string;
  ref: RefObject<HTMLTextAreaElement | null>;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown: (event: {
    key: string;
    nativeEvent: { key: string };
    currentTarget: HTMLTextAreaElement;
    preventDefault: () => void;
  }) => void;
};

function inputOf(node: ReactNode): Input | undefined {
  if (!isValidElement<{ children?: ReactNode; "data-composer"?: string }>(node))
    return;
  if (node.props["data-composer"] !== undefined) return node.props as Input;
  let input: Input | undefined;
  Children.forEach(node.props.children, (child) => {
    input ??= inputOf(child);
  });
  return input;
}

function sendBusy(node: ReactNode): boolean {
  if (
    !isValidElement<{
      children?: ReactNode;
      "aria-label"?: string;
      "aria-busy"?: boolean;
      disabled?: boolean;
    }>(node)
  )
    return false;
  if (node.props["aria-label"] === "Send")
    return !!node.props.disabled && !!node.props["aria-busy"];
  return Children.toArray(node.props.children).some(sendBusy);
}

function fakeElement(tag: string, role?: string, child?: object) {
  return {
    closest(selector: string): object | null {
      const selectors = selector.split(/,\s*/);
      return selectors.includes(tag) ||
        (role && selectors.includes(`[role="${role}"]`))
        ? this
        : null;
    },
    contains(element: object) {
      return element === this || element === child;
    },
  };
}

/** Mount the composer logic and attach its textarea ref before the focus and Stop effects run. */
function composer(
  t: TestContext,
  parked = false,
  sessionId = crypto.randomUUID(),
) {
  const storage = new Map<string, string>();
  const fake = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  };

  let resolve!: (ok: boolean) => void;
  let reject!: (error: Error) => void;
  const response = new Promise<boolean>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const document = Object.assign(new EventTarget(), {
    body: fakeElement("body"),
    activeElement: null as ReturnType<typeof fakeElement> | null,
  });
  const makeWindow = () =>
    Object.assign(new EventTarget(), {
      document,
      sessionStorage: fake,
      HTMLIFrameElement: class {},
    });
  let window = makeWindow();
  Object.assign(globalThis, {
    window,
    document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  t.after(() => {
    Object.assign(globalThis, {
      window,
      document,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    act(() => root.unmount());

    for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, name);
  });
  const sent: string[] = [];
  const props: ComponentProps<typeof ChatComposer> = {
    state: { enabled: true, parkedNotice: parked ? "parked" : undefined },
    draftKey: sessionId,
    pending: false,
    feedback: null,
    prompts: [{ text: "P", id: "1" }],
    onSend: (text) => {
      sent.push(text);
      return response;
    },
  };
  const box = {
    ...fakeElement("textarea"),
    value: "",
    selectionStart: 0,
    selectionEnd: 0,
    focus() {
      document.activeElement = this;
    },
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  let input!: Input;
  let busy = false;
  function Probe() {
    const tree = ChatComposer(props);
    const field = inputOf(tree);
    busy = sendBusy(tree);
    assert.ok(field);
    useLayoutEffect(() => {
      input = field;
      box.value = field.value;
      field.ref.current = box as HTMLTextAreaElement;
    });
    return null;
  }
  function render(change: Partial<typeof props> = {}) {
    Object.assign(props, change);
    act(() => root.render(createElement(Probe)));
  }
  render();
  return {
    box,
    document,
    sent,
    render,
    type(value: string) {
      act(() => input.onChange({ target: { value } }));
    },
    busy: () => busy,
    leave() {
      act(() => root.render(null));
    },
    reload() {
      window = makeWindow();
      Object.assign(globalThis, { window });
      this.remount();
    },
    otherTab() {
      const other = composer(t, false, sessionId);
      assert.ok(!other.busy(), "independent tab");
      other.type("B");
      check(other, "B/B", "second tab");
      Object.assign(globalThis, { window, document });
    },
    stored: () => storage.get("dsp.draft." + props.draftKey) ?? "",
    stop(text = "R") {
      const id = props.draftKey;
      assert.ok(id);
      return () => act(() => restoreDraft(id, text));
    },
    remount(preset: typeof props.preset = null) {
      act(() => root.render(null));
      render({ preset, restore: null });
    },
    async finish(ok: boolean | "reject") {
      await act(() => {
        if (ok === "reject") reject(new Error());
        else resolve(ok);
        return Promise.resolve();
      });
    },
    async key(key: string, handler = input.onKeyDown) {
      const at = key === "ArrowUp" ? 0 : box.value.length;
      box.setSelectionRange(at, at);
      await act(() => {
        handler({
          key,
          nativeEvent: { key },
          currentTarget: box as HTMLTextAreaElement,
          preventDefault() {},
        });
        return Promise.resolve();
      });
    },
  };
}

/** Each pair gives the visible lines and the stored lines, in that order. */
const rows = [
  ["Empty", "/", "T/T", "/", "/", "V/", "R/R"],
  ["Typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/RD"],
  ["Untouched preset", "N/", "T/T", "/", "N/", "V/", "RN/R"],
  ["Stop text", "R/R", "T/T", "/", "R/R", "R/R", "SR/SR"],
  ["Mixed", "RD/RD", "T/T", "/", "RD/RD", "RD/RD", "SRD/SRD"],
  ["Recall over typed", "P/D", "T/T", "D/D", "PD/D", "D/D", "RD/RD"],
  ["Recall over empty", "P/", "T/T", "/", "P/", "V/", "R/R"],
  ["Recall over preset", "P/", "T/T", "N/", "PN/", "V/", "RN/R"],
  ["Recall over Stop", "P/R", "T/T", "R/R", "PR/R", "R/R", "SR/SR"],
  ["Recall over mixed", "P/RD", "T/T", "RD/RD", "PRD/RD", "RD/RD", "SRD/SRD"],
  ["Sent", "/D", "T/DT", "/", "D/D", "V/D", "R/DR"],
  ["Sent with preset", "N/D", "T/DT", "N/", "DN/D", "V/D", "RN/DR"],
  ["Sent with Stop", "R/DR", "T/DT", "R/R", "DR/DR", "R/DR", "SR/DSR"],
  ["Typed after send", "T/DT", "B/DB", "T/T", "DT/DT", "T/DT", "RT/DRT"],
  [
    "Stop after typing",
    "RT/DRT",
    "B/DB",
    "RT/RT",
    "DRT/DRT",
    "RT/DRT",
    "SRT/DSRT",
  ],
  ["Sent recall", "/", "T/T", "/", "P/", "V/", "R/R"],
  ["Sent recall with preset", "N/", "T/T", "N/", "PN/", "V/", "RN/R"],
  ["Sent recall with Stop", "R/R", "T/T", "R/R", "PR/R", "R/R", "SR/SR"],
  ["Sent recall over typed", "D/D", "T/T", "D/D", "PD/D", "D/D", "RD/RD"],
  [
    "Sent recall over mixed",
    "RD/RD",
    "T/T",
    "RD/RD",
    "PRD/RD",
    "RD/RD",
    "SRD/SRD",
  ],
  ["Parked typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/RD"],
  ["Parked preset", "N/", "T/T", "/", "N/", "V/", "RN/R"],
  ["Parked Stop", "R/R", "T/T", "/", "R/R", "R/R", "SR/SR"],
  ["Remounted", "DT/DT", "B/B", "T/T", "DT/DT", "DT/DT", "RDT/RDT"],
  [
    "Remounted with Stop",
    "RDT/RDT",
    "B/B",
    "RDT/RT",
    "RDT/RDT",
    "RDT/RDT",
    "SRDT/SRDT",
  ],
  ["Restored", "D/D", "T/T", "/", "D/D", "VD/D", "RD/RD"],
];
type Composer = ReturnType<typeof composer>;
async function prepare(c: Composer, row: number) {
  if (rows[row - 1][1].includes("D")) c.type("D");
  if ([3, 8, 22].includes(row)) c.render({ preset: { text: "N" } });
  if ([4, 5, 9, 10, 20, 23].includes(row))
    c.render({ restore: { id: 1, text: "R" } });
  if ((row >= 6 && row <= 10) || (row >= 16 && row <= 20))
    await c.key("ArrowUp");
  if (row >= 11 && row <= 25) await c.key("Enter");
  if (row === 12 || row === 17) c.render({ preset: { text: "N" } });
  if ([14, 15, 24, 25].includes(row)) c.type("T");
  if (row >= 24) c.remount();
  if ([13, 15, 18, 25].includes(row))
    c.render({ restore: { id: 1, text: "R" } });
}
function check(c: Composer, pair: string, event: string) {
  const [box, store] = pair.split("/");
  assert.ok(c.box.value === box.split("").join("\n"), event + " box");
  assert.ok(c.stored() === store.split("").join("\n"), event + " store");
}
rows.forEach(([name, start, type, accepted, refused, preset, stop], index) => {
  const row = index + 1;
  test(row + " " + name, async (t) => {
    const stored = start.split("/")[1];
    const restored = stored + "/" + stored;
    if (row === 24 || row === 25) {
      const c = composer(t);
      await prepare(c, 11);
      c.remount();
      if (row === 25) c.render({ restore: { id: 1, text: "R" } });
      await c.finish(true);
      check(c, row === 24 ? "/" : "RD/R", "accepted without later typing");
    }
    if (row === 19 || row === 14 || row === 11) {
      const c = composer(t);
      await prepare(c, row);
      c.remount();
      await c.finish(row !== 11);
      c.render({ preset: { text: "V", serverUnsent: true } });
      check(c, row === 14 ? "VT/T" : "VD/D", "returned after settlement");
    }
    if (row === 19) {
      const c = composer(t);
      await prepare(c, row);
      c.remount();
      c.render({ preset: { text: "W", serverUnsent: true } });
      check(c, "D/D", "before settlement");
      await c.finish(true);
      check(c, "WD/D", "new unsent during inherited send");
      const refusedSend = composer(t);
      await prepare(refusedSend, row);
      refusedSend.remount({ text: "V", serverUnsent: true });
      await refusedSend.finish(false);
      check(refusedSend, "VD/D", "unsent after refusal");
    }
    if (row === 17) {
      const c = composer(t);
      const preset = { text: "V", serverUnsent: true };
      c.render({ preset });
      await c.key("Enter");
      c.type("T");
      c.remount(preset);
      await c.finish(true);
      check(c, "VT/T", "returned server preset");
      c.render({ preset });
      check(c, "VT/T", "stable status");
      c.render({ preset: null });
      c.render({ preset });
      check(c, "VT/T", "same object shown once");

      const later = composer(t);
      later.render({ preset });
      await later.key("Enter");
      later.type("T");
      later.remount();
      await later.finish(true);
      check(later, "T/T", "before return");
      later.render({ preset });
      check(later, "VT/T", "sent preset returned later");
    }
    if (row === 16) {
      const c = composer(t);
      await prepare(c, row);
      c.type("/comp");
      await c.key("Enter");
      assert.ok(c.box.value === "/compact ", "completion");
      assert.equal(c.sent.length, 1);
      await c.finish(true);
    }
    if (row === 26) {
      const c = composer(t);
      c.type("let us go on");
      c.remount({ text: "go", serverUnsent: true });
      assert.ok(c.box.value === "go\nlet us go on", "partial line");
    }
    if (row === 24 || row === 21) {
      const c = composer(t, row === 21);
      await prepare(c, row);
      const original = c.box.value;
      c.type("");
      c.type(original);
      await c.finish(true);
      check(c, start, "retyped");
    }
    if (row === 11 || row === 14) {
      const c = composer(t);
      await prepare(c, row);
      c.leave();
      await c.finish(true);
      c.remount();
      check(c, accepted, "accepted while away");
    }
    if (row === 26) {
      const edited = composer(t);
      const unsent = { text: "V", serverUnsent: true };
      edited.render({ preset: unsent });
      edited.type("D\n" + edited.box.value + "\nT");
      edited.reload();
      edited.render({ preset: unsent });
      check(edited, "DVT/DVT", "edited preset after reload");

      const c = composer(t);
      c.type("D");
      c.remount({ text: "V", serverUnsent: true });
      check(c, preset, "initial preset");
      c.render({
        state: { enabled: false, reason: "disabled", permission: true },
      });
      await c.key("Enter");
      assert.equal(c.sent.length, 0);
      check(c, preset, "disabled");
    }
    if (row === 2) {
      const c = composer(t);
      c.type("/comp");
      await c.key("Tab");
      assert.ok(c.stored() === "/compact ", "command");
      c.type(" ");
      assert.ok(!c.stored(), "blank");
    }
    for (const [event, result] of Object.entries({
      type,
      accepted,
      refused,
      preset,
      reload: restored,
      tab: start,
      change: restored,
      stop,
    })) {
      const c = composer(t, row >= 21 && row <= 23);
      await prepare(c, row);
      check(c, start, "initial");
      const inFlight = row >= 11 && row <= 25;
      assert.equal(c.sent.length, Number(inFlight));
      switch (event) {
        case "type":
          c.type(type[0]);
          break;
        case "accepted":
        case "refused":
          if (!inFlight) await c.key("Enter");
          else await c.key("ArrowUp");
          assert.equal(c.sent.length, Number(row !== 1));
          await c.finish(event === "accepted");
          break;
        case "preset":
          if (row === 26) {
            c.render({ preset: { text: "N" } });
            check(c, start, "suggestion");
          }
          c.render({ preset: { text: "V", serverUnsent: true } });
          break;
        case "reload":
          c.reload();
          break;
        case "tab":
          c.otherTab();
          break;
        case "change":
          c.remount();
          break;
        case "stop":
          c.render({ restore: { id: 2, text: stop[0] } });
          break;
      }
      check(c, result, event);
      if (event === "reload") {
        assert.ok(!c.busy(), "fresh page");
        continue;
      }
      if (inFlight && event !== "accepted" && event !== "refused") {
        await c.finish(true);
        if (event === "tab") check(c, accepted, "acceptance in first tab");
        if (
          (event === "type" && row >= 21) ||
          (event === "preset" && row === 22) ||
          (event === "stop" && (row === 22 || row === 23))
        )
          check(c, result, "late acceptance");
      }
    }
  });
});
for (const outcome of [true, false, "reject"] as const) {
  test(
    "remounted send releases on " +
      (outcome === "reject" ? "rejection" : outcome ? "acceptance" : "refusal"),
    async (t) => {
      const c = composer(t);
      await prepare(c, 24);
      assert.ok(c.busy());
      await c.key("Enter");
      assert.equal(c.sent.length, 1);
      await c.finish(outcome);
      assert.ok(!c.busy());
      await c.key("Enter");
      assert.equal(c.sent.length, 2);
    },
  );
}

test("returning before acceptance cannot send returned text twice", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("Enter");
  c.remount({ text: "V", serverUnsent: true });
  await c.finish(true);
  c.render({ preset: null });
  const visible = c.box.value;
  await c.key("Enter");
  assert.deepEqual({ visible, sent: c.sent }, { visible: "", sent: ["V"] });
});

for (const text of ["V", "W"]) {
  for (const before of [true, false]) {
    test(`returned ${text} reaches a remount ${before ? "before" : "after"} release`, async (t) => {
      const c = composer(t);
      const preset = { text: "V", serverUnsent: true };
      c.render({ preset });
      await c.key("Enter");
      c.remount(preset);
      c.render({ preset: null });
      const fresh = { text, serverUnsent: true };
      if (before) c.render({ preset: fresh });
      await c.finish(true);
      if (!before) {
        assert.equal(c.box.value, "");
        c.render({ preset: fresh });
      }
      assert.equal(c.box.value, text);
    });
  }
}

test("an untouched return survives a missing preset without a send", (t) => {
  const c = composer(t);
  c.remount({ text: "V", serverUnsent: true });
  c.render({ preset: null });
  assert.equal(c.box.value, "V");
});

test("a refused send preserves the returned text across a remount", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  await c.finish(false);
  c.render({ preset: null });
  assert.equal(c.box.value, "V");
});

test("a fresh return replaces an accepted stored draft on remount", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  c.render({ preset: { text: "W", serverUnsent: true } });
  await c.finish(true);
  assert.equal(c.box.value, "W");
});

test("typing during a remounted send survives a fresh return", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.remount(preset);
  await c.key("Enter");
  c.remount(preset);
  c.type("typing");
  c.render({ preset: null });
  c.render({ preset: { text: "W", serverUnsent: true } });
  await c.finish(true);
  assert.equal(c.box.value, "typing");
});

test("a remount clears the old return while the accepted send reads status", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.remount(preset);
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: null });
  assert.equal(c.box.value, "");
  await c.finish(true);
});

for (const [sent, remaining] of [
  ["D", ""],
  ["V", ""],
  ["V", "W"],
]) {
  test(`sending a recalled prompt after accepting ${sent} leaves ${remaining || "an empty box"}`, async (t) => {
    const c = composer(t);
    const preset = sent === "V" ? { text: sent, serverUnsent: true } : null;
    if (preset) c.render({ preset });
    else c.type(sent);
    await c.key("Enter");
    c.remount(preset);
    c.render({ preset: null });
    if (remaining)
      c.render({ preset: { text: remaining, serverUnsent: true } });
    await c.finish(true);
    assert.equal(c.box.value, remaining);
    await c.key("ArrowUp");
    assert.equal(c.box.value, "P");
    await c.key("Enter");
    const visible = c.box.value;
    if (!remaining) await c.key("Enter");
    assert.deepEqual(
      { visible, sent: c.sent },
      { visible: remaining, sent: [sent, "P"] },
    );
  });
}

test("Stop text survives acceptance of a remounted return", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: null });
  c.render({ restore: { id: 1, text: "T" } });
  assert.equal(c.box.value, "T");
  await c.finish(true);
  assert.equal(c.box.value, "T");
});

test("a refusal keeps the full updated return for the next send", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  const text = "V\n\nW";
  c.render({ preset: { text, serverUnsent: true } });
  assert.equal(c.box.value, text);
  await c.finish(false);
  assert.equal(c.box.value, text);
  await c.key("Enter");
  assert.deepEqual(c.sent, ["V", text]);
});

test("a fresh return after acceptance survives a missing preset", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  await c.finish(true);
  c.render({ preset: { text: "W", serverUnsent: true } });
  assert.equal(c.box.value, "W");
  c.render({ preset: null });
  assert.equal(c.box.value, "W");
});

for (const ok of [true, false]) {
  for (const text of ["P", "W"]) {
    for (const before of [true, false]) {
      test(`recall keeps V with ${text} arriving ${before ? "before" : "after"} ${ok ? "acceptance" : "refusal"}`, async (t) => {
        const c = composer(t);
        const preset = { text: "V", serverUnsent: true };
        c.render({ preset });
        await c.key("ArrowUp");
        await c.key("Enter");
        assert.deepEqual(c.sent, ["P"]);
        c.remount(preset);
        c.render({ preset: null });
        const fresh = { text, serverUnsent: true };
        if (before) c.render({ preset: fresh });
        await c.finish(ok);
        if (!before) {
          assert.equal(c.box.value, "V");
          c.render({ preset: fresh });
        }
        assert.equal(c.box.value, text + "\nV");
      });
    }
  }
}

test("acceptance leaves ticket text out of a remounted composer", async (t) => {
  const c = composer(t);
  const ticket = { text: "Ticket text" };
  c.render({ preset: ticket });
  await c.key("Enter");
  c.remount(ticket);
  await c.finish(true);
  assert.equal(c.box.value, "");
});

test("a review suggestion arriving after acceptance fills the empty box", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  await c.finish(true);
  assert.equal(c.box.value, "");
  c.render({ preset: { text: "Review suggestion" } });
  assert.equal(c.box.value, "Review suggestion");
});

for (const remounted of [false, true]) {
  test(`deleting a pending edit in the ${remounted ? "remounted" : "original"} box cannot resend accepted text`, async (t) => {
    const c = composer(t);
    const preset = { text: "V", serverUnsent: true };
    c.render({ preset });
    await c.key("Enter");
    if (remounted) c.remount(preset);
    c.type("x");
    c.type("");
    c.remount(preset);
    c.render({ preset: null });
    await c.finish(true);
    const visible = c.box.value;
    await c.key("Enter");
    assert.deepEqual({ visible, sent: c.sent }, { visible: "", sent: ["V"] });
  });
}

test("Ask during a remounted send fills the box on acceptance", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: { text: "Review suggestion" } });
  await c.finish(true);
  assert.equal(c.box.value, "Review suggestion");
});

test("Stop answers after leaving a chat", (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.leave();
  answer();
  answer();
  c.remount();
  check(c, "R/R", "returned");
});

test("a late Stop merges once with typing in the reopened chat", (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.remount();
  c.type("D");
  answer();
  answer();
  check(c, "RD/RD", "returned");
  c.type(c.box.value + "\nT");
  check(c, "RDT/RDT", "edited");
});

test("acceptance while away keeps the late Stop alone", async (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.type("D");
  await c.key("Enter");
  c.leave();
  answer();
  await c.finish(true);
  c.remount();
  check(c, "R/R", "accepted");
});

test("the same Stop text can return after acceptance", async (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  await c.key("Enter");
  await c.finish(true);
  check(c, "/", "accepted");
  c.remount();
  check(c, "/", "still empty");
  c.render({ restore: { id: 2, text: "R" } });
  check(c, "R/R", "second Stop");
});

test("a late refusal keeps the typed draft in the original session", async (t) => {
  const a = crypto.randomUUID();
  const c = composer(t, false, a);
  c.type("Check");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["Check"]);
  c.leave();
  c.render({ draftKey: crypto.randomUUID() });
  await c.finish(false);
  check(c, "/", "other session");
  c.leave();
  c.render({ draftKey: a });
  assert.equal(c.box.value, "Check");
  assert.equal(c.stored(), "Check");
});

test("switching sessions on a card routes Stop to A while B shows", (t) => {
  const a = crypto.randomUUID();
  const c = composer(t, false, a);
  const answer = c.stop();
  c.leave();
  c.render({ draftKey: crypto.randomUUID() });
  c.type("B");
  answer();
  check(c, "B/B", "other session");
  c.leave();
  c.render({ draftKey: a });
  check(c, "R/R", "original session");
});

test("Stop stores only the return over an untouched server preset", (t) => {
  const c = composer(t);
  c.render({ preset: { text: "N", serverUnsent: true } });
  c.render({ restore: { id: 1, text: "R" } });
  check(c, "RN/R", "preset");
});

test("reload preserves unedited Stop text", (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  c.reload();
  check(c, "R/R", "reload");
});

test("changing chats preserves unedited Stop text", (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  assert.equal(c.box.value, "R");
  c.remount();
  assert.equal(c.box.value, "R");
  assert.equal(c.stored(), "R");
});

test("a late Stop and the server preset survive recall acceptance after reopening", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  const answer = c.stop("M");
  c.leave();
  answer();
  c.remount(preset);
  await c.finish(true);
  c.render({ preset: null });
  check(c, "MV/MV", "after acceptance");
});

test("an accepted recall keeps the server preset after switching chats", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  await c.finish(true);
  c.remount();
  check(c, "V/V", "reopened");
});

test("a refused recall shows the server preset once", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("ArrowUp");
  await c.key("Enter");
  await c.finish(false);
  assert.equal(c.box.value, "P\nV");
  c.remount(preset);
  check(c, "V/V", "reopened after refusal");
});

test("an expanded server preset includes the saved draft once after a refused recall", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  await c.finish(false);
  assert.equal(c.stored(), "V");
  const preset = { text: "V\n\nW", serverUnsent: true };
  c.render({ preset });
  c.remount(preset);
  assert.equal(c.box.value, preset.text);
});

test("reopening a card during a send cannot submit the return twice", async (t) => {
  const c = composer(t);
  c.remount(unsentPreset("returned"));
  await c.key("Enter");
  c.remount(unsentPreset("returned"));
  assert.ok(c.busy());
  await c.key("Enter");
  c.render({ preset: null });
  await c.finish(true);
  assert.equal(c.box.value, "");
  assert.deepEqual(c.sent, ["returned"]);
});

test("returned text leaves focus on another input", (t) => {
  const c = composer(t);
  const other = fakeElement("input");
  c.document.activeElement = other;
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, other);
  assert.equal(c.box.value, "returned");
});

test("returned text leaves focus in a dialog, menu, or listbox outside the composer", (t) => {
  const c = composer(t);
  for (const role of ["dialog", "menu", "listbox"]) {
    const overlay = fakeElement("div", role);
    c.document.activeElement = overlay;
    c.render({ preset: unsentPreset(role) });
    assert.equal(c.document.activeElement, overlay, role);
  }
});

test("returned text focuses the composer when the focused dialog contains it", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("div", "dialog", c.box);
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("returned text moves focus from a button to the textarea", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("button");
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("returned text preserves the caret in the focused textarea", (t) => {
  const c = composer(t);
  c.type("draft");
  c.box.focus();
  c.box.setSelectionRange(2, 2);
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
  assert.equal(c.box.selectionStart, 2);
  assert.equal(c.box.selectionEnd, 2);
});

test("returned text focuses the textarea when nothing has focus", (t) => {
  const c = composer(t);
  c.document.activeElement = c.document.body;
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("Ask moves focus from another element to the textarea", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("input");
  c.render({ preset: { text: "Review suggestion" } });
  assert.equal(c.document.activeElement, c.box);
});
