import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatEventRow } from "./ChatEventRow.js";
import { ChatAttachmentContext } from "./ChatAttachments.js";
import type { SessionAttachment } from "../../../shared/session-attachments.js";

const pic = {
  id: "a",
  name: "sample.png",
  kind: "image" as const,
  mime: "image/png",
  size: 8,
};
function bubble(attachments: SessionAttachment[], text = "") {
  return renderToStaticMarkup(
    createElement(
      ChatAttachmentContext.Provider,
      { value: { sessionId: "chat:one" } },
      createElement(ChatEventRow, {
        event: {
          id: "u",
          type: "user",
          text,
          seq: 1,
          attachments,
          at: "2025-03-05T12:31:00Z",
        },
      }),
    ),
  );
}
test("one fitted thumbnail loads by session and opaque id without placeholder text", () => {
  const html = bubble([pic]);
  assert.match(html, /object-contain/);
  assert.match(html, /Loading picture/);
  assert.match(html, /src="\/api\/chat-attachments\/chat%3Aone\/a"/);
  assert.doesNotMatch(html, /\[image\]|Attached files:/);
});
test("an attachment without a caption shows the time without a copy action", () => {
  const html = bubble([pic]);
  assert.match(html, /<time /);
  assert.doesNotMatch(html, /Copy message/);
});
test("mixed uploads share a grid and caption with non-interactive chips, including SVG", () => {
  const name = "a".repeat(100) + ".txt";
  const html = bubble(
    [
      pic,
      pic,
      { ...pic, id: "s", mime: "image/svg+xml", name: "one.svg" },
      { ...pic, id: "f", name, kind: "text" },
      { ...pic, id: "b", name: "two.pdf", kind: "pdf" },
    ],
    "My caption",
  );
  assert.equal(html.match(/<img /g)?.length, 2);
  assert.match(html, /grid-cols-2/);
  assert.match(html, /one.svg/);
  assert.ok(html.includes(name));
  assert.match(html, /My caption/);
  assert.ok(html.includes("mt-(--space-sm)"));
  assert.doesNotMatch(html, /href=|download/);
  assert.equal(html.match(/<button/g)?.length, 3);
  assert.equal(html.match(/aria-label="Open picture sample.png"/g)?.length, 2);
  assert.match(html, /aria-label="Copy message"/);
});
