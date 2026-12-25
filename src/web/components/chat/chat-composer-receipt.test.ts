import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { ChatComposer } from "./ChatComposer.js";

interface Field {
  readOnly?: boolean;
  disabled?: boolean;
  onRemove?: (id: string) => void;
  attachments?: { id: string }[];
  onPaste?: (event: { preventDefault: () => void }) => void;
  children?: ReactNode;
  "data-composer"?: string;
  "data-has-attachments"?: boolean;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown: (event: {
    key: string;
    nativeEvent: { key: string };
    currentTarget: {
      value: string;
      selectionStart: number;
      selectionEnd: number;
    };
    preventDefault: () => void;
  }) => void;
  onDrop?: (event: {
    dataTransfer: { types: string[]; files: File[] };
    preventDefault: () => void;
  }) => void;
}

function composer(t: TestContext) {
  const document = Object.assign(new EventTarget(), { body: {} });
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
  });
  Object.assign(globalThis, {
    window,
    document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: document,
    }) as unknown as Element,
  );
  t.after(() => {
    act(() => root.unmount());
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });
  let field!: Field;
  let drop!: NonNullable<Field["onDrop"]>;
  let lock: { text: string; files?: SessionAttachmentUpload[] } | undefined;
  let recovery:
    | { text: string; stored: boolean; hadFiles: boolean }
    | undefined;
  let finish!: (ok: boolean) => void;
  let strip!: Field;
  let notes: string[] = [];
  let lose!: (ok: boolean) => void;
  let pending = false;
  const sent: string[][] = [];
  function inspect(node: ReactNode) {
    if (typeof node === "string") notes.push(node);
    if (!isValidElement<Field>(node)) return;
    if (node.props.onRemove) strip = node.props;
    if (node.props["data-composer"] !== undefined) field = node.props;
    if (node.props.onDrop) drop = node.props.onDrop;
    Children.forEach(node.props.children, inspect);
  }
  function Probe() {
    notes = [];
    inspect(
      ChatComposer({
        onUpload: (file) =>
          Promise.resolve({
            name: file.name,
            size: file.size,
            kind: "text",
            mime: "text/plain",
            uploadId: "staged",
          }),

        prompts: [{ id: "prior", text: "recalled" }],
        state: {
          enabled: true,
          lock,
          recovery,
          wait: () =>
            new Promise<boolean>((resolve) => {
              finish = resolve;
            }),
          onStored: () => {
            recovery = undefined;
          },
        },
        pending: false,
        feedback: null,
        onSend: (text, files) => {
          sent.push([text, ...files.map((f) => f.name)]);
          if (!lock) {
            if (pending)
              return new Promise<boolean>((resolve) => {
                lose = (ok) => {
                  lock = { text, files };
                  pending = false;
                  resolve(ok);
                };
              });
            lock = { text, files };
          }
          return Promise.resolve(false);
        },
      }),
    );
    return null;
  }
  const render = () => root.render(createElement(Probe));
  act(render);
  return {
    sent,
    value: () => field.value,
    field: () => field,
    notes: () => notes.join(" "),
    remove() {
      act(() => strip.onRemove?.(strip.attachments?.[0].id ?? ""));
    },
    hold() {
      pending = true;
    },
    async lost() {
      await act(async () => {
        await Promise.resolve();
        lose(false);
        render();
      });
    },
    reload(hadFiles: boolean, stored: boolean) {
      lock = { text: "recalled" };
      act(render);
      assert.equal(field.readOnly, true);
      assert.match(notes.join(" "), /while the page asks if it was sent/);
      lock = undefined;
      recovery = { text: "recalled", stored, hadFiles };
      act(render);
    },
    type(value: string) {
      act(() => field.onChange({ target: { value } }));
    },
    async file(name: string) {
      await act(async () => {
        drop({
          dataTransfer: {
            types: ["Files"],
            files: [new File(["sample"], name, { type: "text/plain" })],
          },
          preventDefault: () => undefined,
        });
        await Promise.resolve();
      });
    },
    async press(key: string) {
      await act(async () => {
        field.onKeyDown({
          key,
          nativeEvent: { key },
          currentTarget: {
            value: field.value,
            selectionStart: 0,
            selectionEnd: 0,
          },
          preventDefault: () => undefined,
        });
        await Promise.resolve();
      });
    },
    async settle(ok = true) {
      lock = undefined;
      await act(async () => {
        await Promise.resolve();
        finish(ok);
        render();
      });
    },
  };
}
test("editing and editing back, history and paste cannot change a locked retry", async (t) => {
  const box = composer(t);
  box.type("first");
  await box.press("Enter");
  assert.equal(box.field().readOnly, true);
  assert.equal(box.field().disabled, false);
  assert.match(box.notes(), /Press Send to try the same message again/);
  box.type("second");
  assert.equal(box.value(), "first");
  box.type("first");
  await box.press("ArrowUp");
  let prevented = false;
  box.field().onPaste?.({
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  await box.press("Enter");
  assert.deepEqual(box.sent, [["first"], ["first"]]);
  await box.settle();
  assert.equal(box.value(), "");
  assert.doesNotMatch(box.notes(), /Dispatch/);
});
test("a files-only retry blocks removal, reattachment and a different file", async (t) => {
  const box = composer(t);
  await box.file("a.txt");
  await box.press("Enter");
  box.remove();
  await box.file("a.txt");
  await box.file("other.txt");
  await box.press("Enter");
  assert.deepEqual(box.sent, [
    ["", "a.txt"],
    ["", "a.txt"],
  ]);
  await box.settle(false);
  assert.equal(box.field()["data-has-attachments"], true);
});
test("an edit and an added file during the original POST survive the late receipt", async (t) => {
  const box = composer(t);
  box.type("first");
  await box.file("a.txt");
  box.hold();
  await box.press("Enter");
  box.type("first plus");
  await box.file("b.txt");
  await box.lost();
  assert.equal(box.value(), "first");
  await box.press("Enter");
  await box.settle();
  assert.equal(box.value(), " plus");
  await box.press("Enter");
  assert.deepEqual(box.sent, [
    ["first", "a.txt"],
    ["first", "a.txt"],
    [" plus", "b.txt"],
  ]);
});
test("a locked recalled prompt returns to the draft underneath only after confirmation", async (t) => {
  const box = composer(t);
  box.type("unfinished");
  await box.press("ArrowUp");
  await box.press("Enter");
  assert.equal(box.value(), "recalled");
  await box.settle();
  assert.equal(box.value(), "unfinished");
});
test("leaving during a recalled send restores the prompt on a negative receipt", (t) => {
  const box = composer(t);
  box.reload(false, false);
  assert.equal(box.value(), "recalled");
  assert.equal(box.field().readOnly, false);
});
for (const stored of [false, true]) {
  test(
    stored
      ? "a stored receipt clears the text after reload with files"
      : "a missing receipt keeps the text and explains missing files",
    (t) => {
      const box = composer(t);
      box.reload(true, stored);
      assert.equal(box.value(), stored ? "" : "recalled");
      assert.equal(
        box.notes().includes("The attached files did not survive the reload"),
        !stored,
      );
    },
  );
}
