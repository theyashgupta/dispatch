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
  "aria-expanded"?: boolean;
  value: string;
  ref: RefObject<HTMLTextAreaElement | null>;
  onChange: (event: {
    target: { value: string; selectionStart: number; selectionEnd: number };
  }) => void;
  onKeyDown: (event: {
    key: string;
    nativeEvent: { key: string };
    currentTarget: HTMLTextAreaElement;
    stopPropagation: () => void;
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

/** Mount the composer logic and attach its textarea ref before the focus and Stop effects run. */
function composer(
  t: TestContext,
  ok: boolean | Promise<boolean> = true,
  parked = false,
) {
  const document = new EventTarget();
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
  });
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
    act(() => root.unmount());
    for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, name);
  });
  const sent: string[] = [];
  const props: ComponentProps<typeof ChatComposer> = {
    capabilities: { readsFileMentions: true },
    state: { enabled: true, parkedNotice: parked ? "parked" : undefined },
    pending: false,
    feedback: null,
    prompts: [{ text: "earlier", id: "1" }],
    onSend: (text) => {
      sent.push(text);
      return Promise.resolve(ok);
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
  function Probe() {
    const field = inputOf(ChatComposer(props));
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
    type(value: string, caret = value.length) {
      act(() =>
        input.onChange({
          target: { value, selectionStart: caret, selectionEnd: caret },
        }),
      );
    },
    get menuOpen() {
      return input["aria-expanded"] === true;
    },
    get keyHandler() {
      return input.onKeyDown;
    },
    async key(key: string, handler = input.onKeyDown) {
      let prevented = false;
      const at = key === "ArrowUp" ? 0 : box.value.length;
      box.setSelectionRange(at, at);
      await act(() => {
        handler({
          key,
          nativeEvent: { key },
          currentTarget: box as HTMLTextAreaElement,
          preventDefault() {
            prevented = true;
          },
          stopPropagation() {},
        });
        return Promise.resolve();
      });
      return prevented;
    },
  };
}

for (const parked of [false, true])
  for (const ok of [true, false]) {
    test(`sending a recall with parked=${parked} and accepted=${ok} preserves held text`, async (t) => {
      const c = composer(t, ok, parked);
      c.type("held");
      await c.key("ArrowUp");
      assert.equal(c.box.value, "earlier");
      assert.equal(c.box.selectionStart, "earlier".length);
      await c.key("Enter");
      assert.deepEqual(c.sent, ["earlier"]);
      assert.equal(c.box.value, ok ? "held" : "earlier\nheld");
    });
  }

test("a returned preset ends recall and keeps what the user typed", async (t) => {
  const c = composer(t);
  c.type("held");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  c.render({ preset: { text: "returned" } });
  assert.equal(c.box.value, "held");
});

test("Stop ends recall before restoring interrupted text", async (t) => {
  const c = composer(t);
  c.type("held");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  c.render({ restore: { id: 1, text: "interrupted" } });
  assert.equal(c.box.value, "interrupted\nheld");
});

test("a stable finding survives rerenders and a new finding replaces it during recall", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "finding A" } });
  await c.key("ArrowUp");
  c.render();
  assert.equal(c.box.value, "earlier");
  c.render({ preset: { text: "finding B" } });
  assert.equal(c.box.value, "finding B");
});

test("Down restores held text until the user edits a recall, without using storage", async (t) => {
  const c = composer(t);
  const reads: string[] = [];
  for (const key of ["localStorage", "sessionStorage"]) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get() {
        reads.push(key);
        return undefined;
      },
    });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  c.type("held");
  await c.key("ArrowUp");
  await c.key("ArrowDown");
  assert.equal(c.box.value, "held");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  c.type("edited");
  await c.key("ArrowDown");
  assert.equal(c.box.value, "edited");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["edited"]);
  assert.equal(c.box.value, "");
  assert.deepEqual(reads, []);
});

test("a return fills the empty box behind a recalled prompt", async (t) => {
  const c = composer(t);
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  c.render({ preset: { text: "returned" } });
  assert.equal(c.box.value, "returned");
  await c.key("ArrowDown");
  assert.equal(c.box.value, "returned");
});

function pendingSend(t: TestContext, parked = false) {
  let resolve!: (ok: boolean) => void;
  const response = new Promise<boolean>((done) => {
    resolve = done;
  });
  const c = composer(t, response, parked);
  return {
    c,
    finish: async (ok: boolean) => {
      await act(async () => {
        resolve(ok);
        await response;
      });
    },
  };
}

for (const recalled of [false, true]) {
  test(`a failed ${recalled ? "recalled" : "typed"} send ends a later recall`, async (t) => {
    const { c, finish } = pendingSend(t);
    c.type("precious");
    if (recalled) await c.key("ArrowUp");
    await c.key("Enter");
    assert.deepEqual(c.sent, [recalled ? "earlier" : "precious"]);
    assert.equal(c.box.value, recalled ? "precious" : "");
    await c.key("ArrowUp");
    assert.equal(c.box.value, "earlier");
    await finish(false);
    assert.equal(c.box.value, recalled ? "earlier\nprecious" : "precious");
  });
}

test("a parked acceptance clears the sent text behind a later recall", async (t) => {
  const { c, finish } = pendingSend(t, true);
  c.type("precious");
  await c.key("Enter");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  await finish(true);
  assert.equal(c.box.value, "");
});

test("a parked acceptance keeps changed text and dismisses the preview", async (t) => {
  const { c, finish } = pendingSend(t, true);
  c.type("first");
  await c.key("Enter");
  c.type("next");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  await finish(true);
  assert.equal(c.box.value, "next");
});

test("a send clear from the previous render ends recall", async (t) => {
  const c = composer(t);
  c.type("precious");
  const send = c.keyHandler;
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  await c.key("Enter", send);
  assert.deepEqual(c.sent, ["precious"]);
  assert.equal(c.box.value, "");
});

test("a slash pick from the previous menu ends recall", async (t) => {
  const c = composer(t);
  c.type("/comp");
  const pick = c.keyHandler;
  c.type("held");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  await c.key("Tab", pick);
  assert.equal(c.box.value, "/compact ");
});

test("Down returns held text when the transcript empties during recall", async (t) => {
  const c = composer(t);
  c.type("held");
  await c.key("ArrowUp");
  c.render({ prompts: [] });
  assert.equal(c.box.value, "earlier");
  await c.key("ArrowDown");
  assert.equal(c.box.value, "held");
});

test("a failed send prepends the message to typing held behind recall", async (t) => {
  const { c, finish } = pendingSend(t);
  c.type("precious");
  await c.key("Enter");
  c.type("next");
  await c.key("ArrowUp");
  assert.equal(c.box.value, "earlier");
  await finish(false);
  assert.equal(c.box.value, "precious\nnext");
});

for (const key of ["Enter", "Tab"]) {
  test(`file menu wraps both ways and picks with ${key}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const c = composer(t);
    c.render({
      runtime: "stream",
      searchFiles: () =>
        Promise.resolve([
          { path: "one", kind: "file" },
          { path: "a b", kind: "directory" },
        ]),
    });
    c.type("see @x more", 6);
    await act(async () => {
      t.mock.timers.tick(200);
      await Promise.resolve();
    });
    await c.key("ArrowUp");
    await c.key("ArrowDown");
    await c.key("ArrowUp");
    await c.key(key);
    assert.equal(c.box.value, 'see @"a b/"  more');
    assert.equal(c.box.selectionStart, 12);
    assert.deepEqual(c.sent, []);
  });
}
test("Escape dismisses suggestions and a failed search cannot swallow send", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({
    runtime: "stream",
    searchFiles: (q) =>
      q === "a"
        ? Promise.resolve([{ path: "one", kind: "file" }])
        : Promise.reject(new Error()),
  });
  c.type("@a");
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  await c.key("Escape");
  await c.key("Enter");
  c.type("@b");
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  await c.key("Enter");
  assert.deepEqual(c.sent, ["@a", "@b"]);
});

test("no file lookup for an answer, lock, or history preview", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  const queries: string[] = [];
  c.render({
    searchFiles: (q) => {
      queries.push(q);
      return Promise.resolve([]);
    },
    prompts: [{ text: "@earlier", id: "p" }],
  });
  c.type("x");
  await c.key("ArrowUp");
  t.mock.timers.tick(200);
  c.render({ state: { enabled: true, lock: { text: "@locked" } } });
  t.mock.timers.tick(200);
  c.render({
    answer: {
      value: "@answer",
      replacingText: false,
      onChange() {},
      onFiles() {},
      onSubmit() {},
    },
  });
  t.mock.timers.tick(200);
  assert.deepEqual(queries, []);
});
test("a stale lookup cannot replace the single current result", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  let resolve = () => {};
  c.render({
    runtime: "stream",
    searchFiles: (q) =>
      q === "a"
        ? new Promise((done) => {
            resolve = () => done([{ path: "old", kind: "file" }]);
          })
        : Promise.resolve([{ path: "new", kind: "file" }]),
  });
  c.type("@a");
  t.mock.timers.tick(200);
  c.type("@ab");
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
    resolve();
  });
  await c.key("Tab");
  assert.equal(c.box.value, "@new ");
});

test("pending file lookup holds Enter and Tab until Escape", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({ runtime: "stream", searchFiles: () => new Promise(() => {}) });
  c.type("@x");
  for (const advance of [0, 200]) {
    t.mock.timers.tick(advance);
    assert.equal(await c.key("Tab"), true);
    assert.equal(await c.key("Enter"), true);
    assert.deepEqual(c.sent, []);
  }
  await c.key("Escape");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["@x"]);
});
for (const key of ["Enter", "Tab"]) {
  test(`${key} never picks a matching row from a previous query`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const c = composer(t);
    c.render({
      runtime: "stream",
      searchFiles: (q) =>
        Promise.resolve(
          q === "a"
            ? [
                { path: "abc", kind: "file" },
                { path: "abd", kind: "file" },
              ]
            : [
                { path: "about", kind: "file" },
                { path: "above", kind: "file" },
              ],
        ),
    });
    c.type("@a");
    await act(async () => {
      t.mock.timers.tick(200);
      await Promise.resolve();
    });
    c.type("@ab");
    await c.key("ArrowDown");
    assert.equal(await c.key(key), true);
    assert.equal(c.box.value, "@ab");
    assert.deepEqual(c.sent, []);
    await act(async () => {
      t.mock.timers.tick(200);
      await Promise.resolve();
    });
    await c.key(key);
    assert.equal(c.box.value, "@about ");
  });
}
test("Enter sends a settled empty query", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({ runtime: "stream", searchFiles: () => Promise.resolve([]) });
  c.type("@none");
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  await c.key("Enter");
  assert.deepEqual(c.sent, ["@none"]);
});
test("inserting a trigger before existing text preserves that text", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({
    runtime: "stream",
    searchFiles: () => Promise.resolve([{ path: "abc", kind: "file" }]),
  });
  c.type("hello.txt");
  c.type("@hello.txt", 1);
  c.type("@ahello.txt", 2);
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  await c.key("Tab");
  assert.equal(c.box.value, "@abc hello.txt");
});

test("a steer sends a leading @ literally without a file search", async (t) => {
  const c = composer(t);
  const sent: unknown[] = [];
  c.render({
    runtime: "stream",
    state: { enabled: true, canSteer: true },
    stop: { pending: false, onStop() {} },
    capabilities: { readsFileMentions: false },
    searchFiles: () => assert.fail("unexpected file search"),
    onSend: (text, files, delivery) => {
      sent.push({ text, files, delivery });
      return Promise.resolve(true);
    },
  });
  c.type("@src/example.ts");
  assert.equal(c.menuOpen, false);
  await c.key("Enter");
  assert.deepEqual(sent, [
    { text: "@src/example.ts", files: [], delivery: "steer" },
  ]);
});

test("a provider without file mentions opens only the slash menu and sends no file search", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  const searches: string[] = [];
  const props = {
    capabilities: { readsFileMentions: false },
    searchFiles: (query: string) => {
      searches.push(query);
      return Promise.resolve([]);
    },
  };
  c.render(props);
  c.type("look @src");
  const opened = c.menuOpen;
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  assert.deepEqual({ opened, searches }, { opened: false, searches: [] });
  c.type("/comp");
  assert.equal(c.menuOpen, true);
  await c.key("Tab");
  assert.equal(c.box.value, "/compact ");
});

for (const key of ["Enter", "Tab"]) {
  test(`${key} cannot pick run.ts after the query changes to readme`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const c = composer(t);
    c.render({
      runtime: "stream",
      searchFiles: () => Promise.resolve([{ path: "run.ts", kind: "file" }]),
    });
    c.type("@r");
    await act(async () => {
      t.mock.timers.tick(200);
      await Promise.resolve();
    });
    c.type("@readme");
    assert.equal(await c.key(key), true);
    assert.equal(c.box.value, "@readme");
    assert.deepEqual(c.sent, []);
  });
}
test("Enter waits for mention support but a failed or unsupported read allows send", async (t) => {
  const c = composer(t);
  c.render({
    runtime: "stream",
    capabilities: undefined,
    searchFiles: () => Promise.resolve([]),
  });
  c.type("@pending");
  await c.key("Enter");
  assert.deepEqual(c.sent, []);
  c.render({ capabilities: { readsFileMentions: false } });
  await c.key("Enter");
  assert.deepEqual(c.sent, ["@pending"]);
});
test("a pick inserted before an older mention preserves both", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({
    runtime: "stream",
    searchFiles: () => Promise.resolve([{ path: "app.ts", kind: "file" }]),
  });
  c.type("@old.ts and more");
  c.type("@a@old.ts and more", 2);
  await act(async () => {
    t.mock.timers.tick(200);
    await Promise.resolve();
  });
  await c.key("Enter");
  assert.equal(c.box.value, "@app.ts @old.ts and more");
});

test("offline Enter sends during either pending read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: false },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  });
  const c = composer(t);
  for (const capabilities of [undefined, { readsFileMentions: true }]) {
    c.render({
      runtime: "stream",
      capabilities,
      searchFiles: () => new Promise(() => {}),
    });
    c.type("@offline");
    t.mock.timers.tick(200);
    assert.equal(await c.key("Tab"), false);
    await c.key("Enter");
  }
  assert.deepEqual(c.sent, ["@offline", "@offline"]);
});
test("Tab waits for an active capability read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = composer(t);
  c.render({
    runtime: "stream",
    capabilities: undefined,
    searchFiles: () => Promise.resolve([]),
  });
  c.type("@file");
  assert.equal(await c.key("Tab"), true);
  c.render({ capabilities: { readsFileMentions: false } });
  assert.equal(await c.key("Tab"), false);
});
