import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ComposerAttachmentStrip,
  type ComposerAttachment,
} from "./ComposerAttachments.js";

function strip(attachments: ComposerAttachment[]) {
  return renderToStaticMarkup(
    createElement(ComposerAttachmentStrip, {
      attachments,
      onRemove: () => {},
      onRetry: () => {},
    }),
  );
}

test("the strip identifies uploads, failures and file-specific actions", () => {
  const item: ComposerAttachment = {
    id: "one",
    name: "one.zip",
    file: new File(["data"], "one.zip"),
    kind: "file",
    size: 4,
    url: null,
    upload: { status: "uploading" },
  };
  assert.equal(strip([]), "");
  assert.match(strip([item]), /Uploading one.zip/);
  const failed = strip([
    {
      ...item,
      upload: { status: "failed", reason: "Connection lost. Try again." },
    },
  ]);
  assert.match(failed, /Connection lost/);
  assert.match(failed, /Retry upload for one.zip/);
  assert.match(failed, /Remove one.zip/);
  const many = strip(
    Array.from({ length: 100 }, (_, i) => ({ ...item, id: i.toString() })),
  );
  assert.equal(many.match(/<li /g)?.length, 100);
  assert.match(many, /overflow-y-auto/);
});
