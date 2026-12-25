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
import { showsQueue } from "../../../shared/chat-queue.js";
import { openDraft } from "./composer-draft.js";
import { ChatComposer } from "./ChatComposer.js";

interface Field {
  children?: ReactNode;
  "data-composer"?: string;
  "data-has-attachments"?: boolean;
  "aria-label"?: string;
  onStop?: () => void;
  onClick?: (event: { ctrlKey: boolean; metaKey: boolean }) => void;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown: (event: {
    key: string;
    metaKey?: boolean;
    ctrlKey?: boolean;
    nativeEvent: object;
    preventDefault: () => void;
  }) => void;
  onDrop?: (event: {
    dataTransfer: { types: string[]; files: File[] };
    preventDefault: () => void;
  }) => void;
}

for (const scenario of ["stored", "review", "file"]) {
  const enabled = scenario === "stored";
  test(
    scenario === "file"
      ? "Stop restores a file sent alone to a running turn without steering"
      : enabled
        ? "the stored composer keeps files and text through acceptance and preserves new typing"
        : "the review session keeps immediate composer clearing and refusal restoration",
    async (t) => {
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
      let sendButton: Field | undefined;
      let canSteer = true;
      let restore: { id: number; text: string } | null = null;
      let stop: () => void;
      let mode: string | undefined;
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
        if (node.props["aria-label"] === (canSteer ? "Steer message" : "Send"))
          sendButton = node.props;
        if (node.props.onStop) stop = node.props.onStop;
        if (node.props.onDrop) drop = node.props.onDrop;
        Children.forEach(node.props.children, inspect);
      }
      function Probe() {
        inspect(
          ChatComposer({
            state: {
              enabled: true,
              canSteer,
              onStored: showsQueue(enabled ? "chat:one" : "review:one")
                ? () => {
                    stored = true;
                  }
                : undefined,
            },
            restore,
            stop: {
              pending: false,
              onStop() {
                restore = { id: 1, text: "" };
                root.render(createElement(Probe));
              },
            },
            pending: false,
            feedback: null,
            onSend: (text, files, delivery) => {
              mode = delivery;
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
      assert.equal(Boolean(sendButton), false);
      canSteer = false;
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
      assert.equal(Boolean(sendButton), true);

      const click = (queued: boolean) => {
        const button = sendButton;
        assert.ok(button?.onClick);
        button.onClick({ ctrlKey: queued, metaKey: queued });
      };
      if (scenario === "file") {
        await act(async () => {
          click(false);
          resolve(true);
          await response;
        });
        assert.deepEqual(sent, ["", "note.txt"]);
        assert.equal(mode, undefined);
        assert.equal(Boolean(field["data-has-attachments"]), false);
        act(() => stop());
        assert.ok(field["data-has-attachments"]);
        assert.equal(field.value, "");
        return;
      }
      canSteer = true;
      type("hello");
      const enter = (queued: boolean) =>
        field.onKeyDown({
          key: "Enter",
          ctrlKey: queued,
          metaKey: queued,
          nativeEvent: {},
          preventDefault: () => undefined,
        });
      act(() => (enabled ? enter(false) : click(true)));
      assert.equal(mode, enabled ? "steer" : "queue");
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
      await act(async () => {
        if (enabled) enter(true);
        else click(false);
        await response;
      });
      assert.equal(mode, enabled ? "queue" : "steer");
      if (!enabled) assert.equal(field.value, "hello\nlater");
      canSteer = false;
      sendButton = undefined;
      type("queue this");
      await act(async () => {
        click(false);
        await response;
      });
      assert.equal(mode, undefined);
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
