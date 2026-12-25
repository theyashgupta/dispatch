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
import { renderToStaticMarkup } from "react-dom/server";
import { ChatErrorBanner } from "./ChatErrorBanner.js";

test("dismiss hides one error, a repeated message and a reload can show again", (t) => {
  const document = new EventTarget();
  const window = { document, HTMLIFrameElement: class {} };
  Object.assign(globalThis, {
    document,
    window,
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
  let banner: ReactNode;
  let dismiss: () => void;
  function Probe({ id }: { id: string }) {
    const result = ChatErrorBanner({
      events: [{ id, seq: 1, type: "error", text: "Failed" }],
    });
    banner = result;
    if (isValidElement<{ children: ReactNode }>(banner)) {
      Children.forEach(banner.props.children, (child) => {
        if (
          isValidElement<{ onClick?: () => void }>(child) &&
          child.props.onClick
        )
          dismiss = child.props.onClick;
      });
    }
    return null;
  }
  function show(id: string, key = "tab") {
    act(() => root.render(createElement(Probe, { id, key })));
    return renderToStaticMarkup(banner);
  }
  assert.match(show("a"), /Failed/);
  act(() => dismiss());
  assert.equal(show("a"), "");
  assert.match(show("b"), /Failed/);
  assert.match(show("a", "reload"), /Failed/);
});
