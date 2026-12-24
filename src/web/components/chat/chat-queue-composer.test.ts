import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { queueKinds, showsQueue } from "../../../shared/chat-queue.js";
import { openDraft } from "./composer-draft.js";
import { ChatComposer } from "./ChatComposer.js";

interface Field {
  children?: ReactNode;
  "data-composer"?: string;
  "data-has-attachments"?: boolean;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown: (event: {
    key: string;
    nativeEvent: object;
    preventDefault: () => void;
  }) => void;
  onDrop?: (event: {
    dataTransfer: { types: string[]; files: File[] };
    preventDefault: () => void;
  }) => void;
}

for (const enabled of [false, true]) {
  test(
    enabled
      ? "the stored composer keeps files and text through acceptance and preserves new typing"
      : "the empty kind list keeps immediate composer clearing and refusal restoration",
    async (t) => {
      if (enabled) queueKinds.add("chat");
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
        queueKinds.delete("chat");
        for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
          Reflect.deleteProperty(globalThis, key);
      });
      let field!: Field;
      let drop!: NonNullable<Field["onDrop"]>;
      let stored = false;
      let resolve!: (ok: boolean) => void;
      const response = new Promise<boolean>((done) => {
        resolve = done;
      });
      const sent: string[] = [];
      function inspect(node: ReactNode) {
        if (!isValidElement<Field>(node)) return;
        if (node.props["data-composer"] !== undefined) field = node.props;
        if (node.props.onDrop) drop = node.props.onDrop;
        Children.forEach(node.props.children, inspect);
      }
      function Probe() {
        inspect(
          ChatComposer({
            state: {
              enabled: true,
              onStored: showsQueue("chat:one")
                ? () => {
                    stored = true;
                  }
                : undefined,
            },
            pending: false,
            feedback: null,
            onSend: (text, files) => {
              sent.push(text, ...files.map((f) => f.name));
              return response;
            },
          }),
        );
        return null;
      }
      act(() => root.render(createElement(Probe)));
      const type = (value: string) => {
        act(() => field.onChange({ target: { value } }));
      };
      type("hello");
      await act(async () => {
        drop({
          dataTransfer: {
            types: ["Files"],
            files: [new File(["test"], "note.txt", { type: "text/plain" })],
          },
          preventDefault: () => undefined,
        });
        await Promise.resolve();
      });
      act(() =>
        field.onKeyDown({
          key: "Enter",
          nativeEvent: {},
          preventDefault: () => undefined,
        }),
      );
      assert.deepEqual(sent, ["hello", "note.txt"]);
      assert.equal(field.value, enabled ? "hello" : "");
      assert.equal(!!field["data-has-attachments"], enabled);
      assert.equal(stored, false);
      type(field.value + "later");
      await act(async () => {
        resolve(enabled);
        await response;
      });
      assert.equal(field.value, enabled ? "later" : "hello\nlater");
      assert.equal(!!field["data-has-attachments"], !enabled);
      assert.equal(stored, enabled);
    },
  );
}

test("replacing submitted text keeps the entire edit, including its shared prefix", () => {
  const draft = openDraft();
  const settle = draft.begin(true, false, "Fix A");
  draft.edit("Fix B");
  draft.edit("Fix B now");
  settle(true);
  assert.equal(draft.remaining(), "Fix B now");
});
test("only deleting submitted characters protects the whole draft", () => {
  const draft = openDraft();
  const settle = draft.begin(true, false, "Fix A");
  draft.edit("Fix this A");
  draft.edit("Fix it A");
  settle(true);
  assert.equal(draft.remaining(), "it ");
});
