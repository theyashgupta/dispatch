import assert from "node:assert/strict";
import test from "node:test";
import { attachmentLayout } from "./attachment-layout.js";
test("a single raster keeps its aspect ratio alongside files, repeated pictures fill two columns", () => {
  const image = {
    id: "one",
    name: "icon",
    kind: "image" as const,
    mime: "image/webp",
    size: 8,
  };
  const svg = { ...image, mime: "image/svg+xml" };
  const layout = attachmentLayout([image, svg]);
  assert.deepEqual(layout.chips, [svg]);
  assert.deepEqual(layout.images, [image]);
  assert.equal(layout.fit, "object-contain");
  assert.equal(attachmentLayout([image, image]).columns, "grid-cols-2");
});
