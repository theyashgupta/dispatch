import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "../ui/dialog.js";
import { createRoot } from "react-dom/client";
import { ChatPictureContent, ChatPictureDialog } from "./ChatPictureDialog.js";

const name = "revision-".repeat(12) + "one.png";
function render(src: string | undefined, count: number) {
  return renderToStaticMarkup(
    createElement(
      Dialog,
      { open: true },
      createElement(ChatPictureContent, {
        picture: { key: "user:0", name, src },
        count,
        index: count - 1,
        navigate: () => undefined,
        close: () => undefined,
      }),
    ),
  );
}

test("a single live picture has a labelled viewport and no arrows while loading", () => {
  const src = "data:image/png;base64,AA==";
  const html = render(src, 1);
  assert.ok(html.includes('src="' + src + '"'));
  assert.ok(html.includes('aria-label="' + name + ', zoomable picture"'));
  assert.match(html, /Loading picture/);
  assert.match(html, /100% zoom/);
  assert.match(html, /aria-label="Close picture"/);
  assert.doesNotMatch(html, /Previous picture|Next picture/);
});

test("a missing source still allows navigation and closing", () => {
  const html = render(undefined, 3);
  assert.match(html, /Picture unavailable/);
  assert.doesNotMatch(html, /<img|Loading picture/);
  assert.match(html, /3 of 3/);
  for (const label of ["Previous picture", "Next picture", "Close picture"])
    assert.ok(html.includes('aria-label="' + label + '"'));
});

test("losing the selected picture closes the dialog", (t) => {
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
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });
  const close = t.mock.fn();
  act(() =>
    root.render(
      createElement(ChatPictureDialog, {
        pictures: [],
        initial: {
          key: "queue:0",
          name,
          src: "/api/chat-attachments/chat/a",
          position: 0,
          size: 1,
        },
        onClose: close,
        restoreFocus: () => undefined,
      }),
    ),
  );
  assert.equal(close.mock.callCount(), 1);
});

test("only a primary click that starts and ends on empty space closes the picture", (t) => {
  const close = t.mock.fn();
  type Press = { target: object; currentTarget: object; button: number };
  type Handlers = {
    onPointerDown: (event: Press) => void;
    onPointerUp: (event: Press) => void;
    onClick: (event: Press) => void;
  };
  let area!: Handlers;
  function Probe() {
    const content = ChatPictureContent({
      picture: { key: "one", name, src: "one.png" },
      count: 1,
      index: 0,
      navigate: () => undefined,
      close,
    }) as ReactElement<{ children: ReactNode }>;
    const child = Children.toArray(content.props.children).find(
      (item) =>
        isValidElement<Handlers>(item) &&
        typeof item.props.onPointerDown === "function",
    );
    assert.ok(isValidElement<Handlers>(child));
    area = child.props;
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const target = {};
  const empty = { target, currentTarget: target, button: 0 };
  const image = { ...empty, target: {} };
  const secondary = { ...empty, button: 2 };
  area.onPointerDown(empty);
  area.onPointerUp(empty);
  assert.equal(close.mock.callCount(), 0);
  area.onClick(empty);
  assert.equal(close.mock.callCount(), 1);
  for (const [down, up] of [
    [secondary, secondary],
    [image, empty],
    [empty, image],
  ]) {
    area.onPointerDown(down);
    area.onPointerUp(up);
    area.onClick(empty);
  }
  assert.equal(close.mock.callCount(), 1);
});
