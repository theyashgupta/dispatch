import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "../ui/dialog.js";
import { ChatPictureContent } from "./ChatPictureDialog.js";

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
