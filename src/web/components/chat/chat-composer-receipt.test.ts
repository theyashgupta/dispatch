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
  let acceptedText: string | undefined;
  const sent: string[][] = [];
  function inspect(node: ReactNode) {
    if (!isValidElement<Field>(node)) return;
    if (node.props["data-composer"] !== undefined) field = node.props;
    if (node.props.onDrop) drop = node.props.onDrop;
    Children.forEach(node.props.children, inspect);
  }
  function Probe() {
    inspect(
      ChatComposer({
        prompts: [{ id: "prior", text: "recalled" }],
        state: {
          enabled: true,
          acceptedText,
          onStored: () => {
            acceptedText = undefined;
          },
        },
        pending: false,
        feedback: null,
        onSend: (text, files) => {
          sent.push([text, ...files.map((f) => f.name)]);
          return Promise.reject(new Error("lost reply"));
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
    accept(text: string) {
      acceptedText = text;
      act(render);
    },
  };
}
test("a late receipt drops the sent files and keeps later attachments", async (t) => {
  const box = composer(t);
  box.type("first");
  await box.file("first.txt");
  await box.press("Enter");
  assert.deepEqual(box.sent, [["first", "first.txt"]]);
  box.type("second");
  await box.file("second.txt");
  box.accept("first");
  await box.press("Enter");
  assert.deepEqual(box.sent, [
    ["first", "first.txt"],
    ["second", "second.txt"],
  ]);
});
test("a late receipt dismisses the recalled prompt and restores the draft underneath", async (t) => {
  const box = composer(t);
  box.type("unfinished");
  await box.press("ArrowUp");
  await box.press("Enter");
  assert.deepEqual(box.sent, [["recalled"]]);
  assert.equal(box.value(), "recalled");
  box.accept("recalled");
  assert.equal(box.value(), "unfinished");
});
