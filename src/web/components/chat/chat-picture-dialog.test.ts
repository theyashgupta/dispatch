import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { GalleryItem } from "./picture-gallery.js";
import { ChatMessageList } from "./ChatMessageList.js";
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

function dialogRoot(t: TestContext) {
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
  return root;
}

test("losing the selected picture closes the dialog", (t) => {
  const root = dialogRoot(t);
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

test("the viewer keeps showing the same message's picture while the list changes", (t) => {
  const root = dialogRoot(t);
  const a = {
    key: "queue-a:0",
    name,
    src: "/api/chat-attachments/chat/shared",
    size: 123,
    position: 0,
  };
  const b = { ...a, key: "queue-b:0" };
  const liveA = { ...a, src: "data:image/png;base64,AA==" };
  const liveB = { ...b, src: liveA.src };
  const pending = { ...liveA, key: "pending-send:0" };
  const k = {
    ...a,
    key: "k:0",
    size: 456,
    src: "/api/chat-attachments/chat/k",
  };
  const old = { ...a, key: "old:0" };
  const storedA = { ...a, key: "stored-a:0" };
  const storedB = { ...b, key: "stored-b:0" };
  const renamed = {
    ...storedA,
    name: "another.png",
    src: "/api/chat-attachments/chat/other",
  };
  const cases: {
    label: string;
    initial: GalleryItem;
    steps: [GalleryItem[], GalleryItem][];
    navigate?: boolean;
  }[] = [
    ...[pending, liveA].map((initial) => ({
      label: "an older copy cannot replace " + initial.key + " during a gap",
      initial,
      steps: [
        [[old, initial], initial],
        [[old], initial],
        [[old, storedA], storedA],
      ] satisfies [GalleryItem[], GalleryItem][],
    })),
    {
      label: "a queued preview returns before its stored copy arrives",
      initial: liveA,
      steps: [
        [[old, liveA], liveA],
        [[old], liveA],
        [[old, liveA], liveA],
        [[old, storedA], storedA],
      ],
    },
    ...[liveA, a].flatMap((queued) => [
      {
        label: "a pending send moves directly to " + queued.src,
        initial: pending,
        steps: [
          [[k, pending], pending],
          [[k, queued], queued],
        ] satisfies [GalleryItem[], GalleryItem][],
      },
      {
        label: "a pending send overlaps its queue row " + queued.src,
        initial: pending,
        steps: [
          [[k, pending], pending],
          [[k, queued, pending], pending],
          [[k, queued], queued],
        ] satisfies [GalleryItem[], GalleryItem][],
      },
    ]),
    {
      label: "a queued preview stays when its stored copy was listed at open",
      initial: liveA,
      steps: [
        [[storedA, liveA], liveA],
        [[storedA], liveA],
      ],
    },
    {
      label: "A and B land together while A is open",
      initial: a,
      steps: [
        [[a, b], a],
        [[storedA, storedB], storedA],
      ],
    },
    {
      label: "prepended history cannot replace a pending send",
      initial: pending,
      steps: [
        [[k, pending], pending],
        [[old, k, pending], pending],
        [[old, k], pending],
      ],
    },
    ...[a, liveA].map((initial) => ({
      label: "a renamed picture arrives before removal of " + initial.src,
      initial,
      steps: [
        [[initial], initial],
        [[renamed, initial], initial],
        [[renamed], renamed],
      ] satisfies [GalleryItem[], GalleryItem][],
    })),
    {
      label: "a second queue entry cannot take the place of A",
      initial: a,
      steps: [
        [[storedA, a], a],
        [[storedA, b], storedA],
      ],
    },
    {
      label: "the stored URL appears before the queue poll removes A",
      initial: a,
      steps: [
        [[a], a],
        [[storedA, a], a],
        [[storedA], storedA],
      ],
    },
    {
      label:
        "the preview follows the last matching stored picture after polling",
      initial: liveA,
      steps: [
        [[old, liveA], liveA],
        [[old, storedA, liveA], liveA],
        [[old, storedA], storedA],
      ],
    },
    {
      label: "history arrives before A lands",
      initial: a,
      steps: [
        [[a], a],
        [[old, a], a],
        [[old, storedA], storedA],
      ],
    },
    {
      label: "B stays selected while A then B land",
      initial: b,
      steps: [
        [[a, b], b],
        [[storedA, b], b],
        [[storedA, storedB], storedB],
      ],
    },
    {
      label: "identical live previews land one at a time",
      initial: liveB,
      steps: [
        [[liveA, liveB], liveB],
        [[storedA, liveB], liveB],
        [[storedA, storedB], storedB],
      ],
    },
    {
      label: "B lands while A is open",
      initial: a,
      steps: [
        [[a, b], a],
        [[a, storedB], a],
        [[storedB, storedA], storedA],
      ],
    },
    {
      label: "A stays pinned when B lands before it in the list",
      initial: a,
      steps: [
        [[a, b], a],
        [[storedA, b], storedA],
        [[storedB, storedA], storedA],
      ],
    },
    {
      label: "the same bytes land under another name and URL",
      initial: a,
      steps: [
        [[a], a],
        [[renamed], renamed],
      ],
    },
    {
      label: "navigation keeps the original opener",
      initial: b,
      navigate: true,
      steps: [
        [[a, b], b],
        [[storedA, b], storedA],
        [[storedA, storedB, b], storedA],
        [[storedA, storedB], storedA],
      ],
    },
  ];
  type Content = {
    children: ReactElement<{
      picture: GalleryItem;
      count: number;
      index: number;
      navigate: (step: -1 | 1) => void;
    }>;
    onCloseAutoFocus: (event: Event) => void;
  };
  let content: Content | undefined;
  let focus = "";
  function Probe({
    initial,
    pictures,
  }: {
    initial: GalleryItem;
    pictures: GalleryItem[];
  }) {
    const dialog = ChatPictureDialog({
      initial,
      pictures,
      onClose: () => undefined,
      restoreFocus: (key) => {
        focus = key;
      },
    }) as ReactElement<{ children: ReactElement<Content> }> | null;
    content = dialog?.props.children.props;
    return null;
  }
  for (const { label, initial, steps, navigate } of cases) {
    focus = "";
    for (const [index, [pictures, expected]] of steps.entries()) {
      act(() =>
        root.render(createElement(Probe, { key: label, initial, pictures })),
      );
      assert.equal(
        content?.children.props.picture.key,
        expected.key,
        label + " step " + index,
      );
      const gallery = pictures.includes(expected)
        ? pictures
        : [...pictures, expected];
      assert.equal(content?.children.props.count, gallery.length, label);
      assert.equal(
        content?.children.props.index,
        gallery.indexOf(expected),
        label,
      );
      if (navigate && index === 0)
        act(() => {
          content?.children.props.navigate(-1);
        });
    }
    content?.onCloseAutoFocus(new Event("close"));
    const opener = navigate ? storedB : steps[steps.length - 1][1];
    assert.equal(focus, opener.key, label + " focus");
  }
});

test("the conversation content cannot take click focus before picture focus restoration", () => {
  const html = renderToStaticMarkup(
    createElement(ChatMessageList, {
      history: false,
      events: [],
      hasOlder: false,
      loadingOlder: false,
      onLoadOlder: () => undefined,
      live: true,
    }),
  );
  assert.doesNotMatch(html, /<div(?=[^>]*chat-reading)[^>]*tabindex="-1"/i);
});
