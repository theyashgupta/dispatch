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

/** Mount the composer logic and attach its textarea ref before the focus and Stop effects run. */
function composer(
  t: TestContext,
  parked = false,
  sessionId = crypto.randomUUID(),
) {
  const storage = new Map<string, string>();
  const key = "dsp.draft." + sessionId;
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
  const document = new EventTarget();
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
    value: "",
    selectionStart: 0,
    selectionEnd: 0,
    focus() {},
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
    stored: () => storage.get(key) ?? "",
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
  ["Empty", "/", "T/T", "/", "/", "V/", "R/"],
  ["Typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/D"],
  ["Untouched preset", "N/", "T/T", "/", "N/", "V/", "RN/"],
  ["Stop text", "R/", "T/T", "/", "R/", "R/", "SR/"],
  ["Mixed", "RD/D", "T/T", "/", "RD/D", "RD/D", "SRD/D"],
  ["Recall over typed", "P/D", "T/T", "D/D", "PD/D", "D/D", "RD/D"],
  ["Recall over empty", "P/", "T/T", "/", "P/", "V/", "R/"],
  ["Recall over preset", "P/", "T/T", "N/", "PN/", "V/", "RN/"],
  ["Recall over Stop", "P/", "T/T", "R/", "PR/", "R/", "SR/"],
  ["Recall over mixed", "P/D", "T/T", "RD/D", "PRD/D", "RD/D", "SRD/D"],
  ["Sent", "/D", "T/DT", "/", "D/D", "V/D", "R/D"],
  ["Sent with preset", "N/D", "T/DT", "N/", "DN/D", "V/D", "RN/D"],
  ["Sent with Stop", "R/D", "T/DT", "R/", "DR/D", "R/D", "SR/D"],
  ["Typed after send", "T/DT", "B/DB", "T/T", "DT/DT", "T/DT", "RT/DT"],
  ["Stop after typing", "RT/DT", "B/DB", "RT/T", "DRT/DT", "RT/DT", "SRT/DT"],
  ["Sent recall", "/", "T/T", "/", "P/", "V/", "R/"],
  ["Sent recall with preset", "N/", "T/T", "N/", "PN/", "V/", "RN/"],
  ["Sent recall with Stop", "R/", "T/T", "R/", "PR/", "R/", "SR/"],
  ["Sent recall over typed", "D/D", "T/T", "D/D", "PD/D", "D/D", "RD/D"],
  ["Sent recall over mixed", "RD/D", "T/T", "RD/D", "PRD/D", "RD/D", "SRD/D"],
  ["Parked typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/D"],
  ["Parked preset", "N/", "T/T", "/", "N/", "V/", "RN/"],
  ["Parked Stop", "R/", "T/T", "/", "R/", "R/", "SR/"],
  ["Remounted", "DT/DT", "B/B", "T/T", "DT/DT", "DT/DT", "RDT/DT"],
  [
    "Remounted with Stop",
    "RDT/DT",
    "B/B",
    "RDT/T",
    "RDT/DT",
    "RDT/DT",
    "SRDT/DT",
  ],
  ["Restored", "D/D", "T/T", "/", "D/D", "VD/D", "RD/D"],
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
      check(c, row === 24 ? "/" : "RD/", "accepted without later typing");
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
