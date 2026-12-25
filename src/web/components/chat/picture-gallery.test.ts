import assert from "node:assert/strict";
import test from "node:test";
import {
  chatPictures,
  pictureIndex,
  resolvePicture,
  pictureWidth,
  pictureZoom,
  picturePan,
} from "./picture-gallery.js";

const file = {
  id: "a",
  kind: "image" as const,
  name: "one.png",
  mime: "image/png",
  size: 12,
};
const row = {
  id: "sent",
  seq: 2,
  type: "user" as const,
  text: "",
  attachments: [file, { ...file, mime: "image/svg+xml" }, file],
};
const preview = "data:image/png;base64,AA==";
const pictures = chatPictures(
  [
    { ...row, id: "old", seq: 1, attachments: [file] },
    row,
    {
      ...row,
      id: "pending-send",
      seq: 3,
      attachments: [{ ...file, id: "pending-0" }],
    },
  ],
  { sessionId: "chat:one", previews: { "pending-0": preview } },
);

test("loaded messages retain duplicate pictures and omit chips", () => {
  assert.deepEqual(
    pictures.map((p) => p.key),
    ["old:0", "sent:0", "sent:1", "pending-send:0"],
  );
  assert.equal(pictures[0].src, "/api/chat-attachments/chat%3Aone/a");
  assert.equal(pictures[3].src, preview);
});

test("navigation wraps across messages and preserves selection through prepend and append", () => {
  for (const [key, step, index] of [
    ["old:0", -1, 3],
    ["pending-send:0", 1, 0],
    ["sent:1", 0, 2],
    ["sent:0", -1, 0],
    ["sent:1", 1, 3],
  ] as const)
    assert.equal(pictureIndex(pictures, key, step), index);
  assert.equal(pictureIndex(pictures.slice(1, 3), "sent:1"), 1);
  assert.equal(pictureIndex(pictures.slice(0, 1), "old:0", 1), 0);
  assert.equal(pictureIndex([], "gone"), -1);
});

test("fit respects both dimensions without upscaling", () => {
  for (const [width, height, zoom, expected] of [
    [800, 400, 1, 400],
    [400, 800, 1, 150],
    [80, 40, 1, 80],
    [800, 400, 8, 3200],
  ]) {
    assert.equal(
      pictureWidth({ width, height }, { width: 400, height: 300 }, zoom),
      expected,
    );
  }
});

test("toggle, keyboard steps and wheel zoom stay within fit and eight times fit", () => {
  for (const [zoom, input, expected] of [
    [1, "Enter", 2],
    [2, " ", 1],
    [2, "+", 3],
    [1, "=", 1.5],
    [3, "-", 2],
    [8, "0", 1],
    [1, "-", 1],
    [7, "+", 8],
    [2, 1000, 1],
    [2, -1000, 8],
    [1, -100, Math.E],
  ] as const)
    assert.equal(pictureZoom(zoom, input), expected);
});

test("horizontal arrows navigate unless the zoomed picture overflows sideways", () => {
  assert.equal(picturePan("ArrowLeft", 1, true), null);
  assert.equal(picturePan("ArrowRight", 2, false), null);
  assert.deepEqual(picturePan("ArrowLeft", 2, true), { left: -40 });
  assert.deepEqual(picturePan("ArrowRight", 2, true), { left: 40 });
  assert.deepEqual(picturePan("ArrowUp", 2, false), { top: -40 });
  assert.deepEqual(picturePan("ArrowDown", 2, true), { top: 40 });
});

test("a live picture stays visible until its stored counterpart arrives", () => {
  const pending = pictures[3];
  const known = new Set(pictures.map((item) => item.key));
  const stored = {
    ...pending,
    key: "stored:0",
    src: "/api/chat-attachments/chat%3Aone/b",
  };
  assert.equal(resolvePicture([pictures[2]], pending, known), pending);
  assert.equal(resolvePicture(pictures.slice(0, 3), pending, known), pending);
  const duplicate = { ...stored, key: "duplicate:0" };
  assert.equal(resolvePicture([stored, duplicate], pending, known), stored);
  const previous = new Set([...known, duplicate.key]);
  assert.equal(
    resolvePicture([stored, duplicate], pending, known, previous),
    stored,
  );
  previous.add(stored.key);
  assert.equal(
    resolvePicture([stored, duplicate], pending, known, previous),
    duplicate,
  );
  assert.equal(
    resolvePicture([...pictures.slice(0, 3), stored], pending, known),
    stored,
  );
  assert.equal(resolvePicture([stored], pictures[0], known), undefined);
});

test("the queued URL wins over a changed row key and an older copy", () => {
  const queued = { ...pictures[0], key: "queue-new:0" };
  const stored = { ...queued, key: "transcript:0", name: "renamed.png" };
  const known = new Set([pictures[0].key, queued.key]);
  assert.equal(resolvePicture([pictures[0], stored], queued, known), stored);
});

test("the first pending send at seq 1 becomes transcript seq 0 without a duplicate", () => {
  const [pending] = chatPictures(
    [
      {
        ...row,
        id: "pending-send",
        seq: 1,
        attachments: [{ ...file, id: "pending-0" }],
      },
    ],
    { previews: { "pending-0": preview } },
  );
  const stored = chatPictures(
    [{ ...row, id: "first", seq: 0, attachments: [file] }],
    { sessionId: "chat:one" },
  );
  assert.equal(
    resolvePicture(stored, pending, new Set([pending.key])),
    stored[0],
  );
});

test("a tall picture fits without rounding its height past the viewport", () => {
  assert.equal(
    pictureWidth({ width: 750, height: 6000 }, { width: 390, height: 756 }, 1),
    94,
  );
});
