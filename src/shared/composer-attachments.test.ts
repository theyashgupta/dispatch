import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_ATTACHMENTS_MAX,
  SESSION_ATTACHMENTS_TOTAL_BYTES,
} from "./session-attachments.js";
import {
  admitAttachments,
  formatBytes,
  hasSendableContent,
  pasteTakesFiles,
  unreadableRefusal,
} from "./composer-attachments.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const TEXT = new TextEncoder().encode("hello");
const BINARY = new Uint8Array([0x41, 0x00, 0x42]);

const file = (name: string, bytes: Uint8Array, size = bytes.length) => ({
  name,
  size,
  bytes,
});

test("image, pdf and text files are admitted with the kind read from their bytes", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7");
  const { accepted, refusals } = admitAttachments(
    [],
    [file("a.png", PNG), file("b.pdf", pdf), file("c.md", TEXT)],
  );
  assert.deepEqual(refusals, []);
  assert.deepEqual(
    accepted.map((a) => [a.name, a.kind]),
    [
      ["a.png", "image"],
      ["b.pdf", "pdf"],
      ["c.md", "text"],
    ],
  );
});

test("the type comes from the bytes, never the name", () => {
  const { accepted, refusals } = admitAttachments(
    [],
    [file("notes.txt", BINARY), file("photo.txt", PNG)],
  );
  assert.deepEqual(
    accepted.map((a) => a.kind),
    ["file", "image"],
  );
  assert.deepEqual(refusals, []);
});

test("only images count toward the combined image limit", () => {
  const image = 10 * 1024 * 1024;
  const held = [
    { size: SESSION_ATTACHMENTS_TOTAL_BYTES - image, kind: "image" as const },
  ];
  const result = admitAttachments(held, [
    file("notes", BINARY, SESSION_ATTACHMENT_MAX_BYTES),
    file("last", PNG, image),
    file("extra", PNG),
    file("large", PNG, image + 1),
    file("binary", BINARY, SESSION_ATTACHMENT_MAX_BYTES + 1),
    file("empty", new Uint8Array()),
  ]);
  assert.deepEqual(
    result.accepted.map((a) => a.name),
    ["notes", "last"],
  );
  assert.match(result.refusals.join(" "), /80 MiB.*10 MiB.*50 MiB.*empty/);
});

test("100 files fit and the next one is refused", () => {
  const files = Array.from({ length: 101 }, () => file("note", TEXT));
  const result = admitAttachments([], files);
  assert.equal(result.accepted.length, SESSION_ATTACHMENTS_MAX);
  assert.equal(result.refusals.length, 1);
});

test("formatBytes reads as B, KB and MB", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(12 * 1024), "12 KB");
  assert.equal(formatBytes(1.5 * 1024 * 1024), "1.5 MB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5 MB");
  assert.equal(formatBytes(12 * 1024 * 1024), "12 MB");
});

test("a draft sends with text, or with attachments and no text", () => {
  assert.equal(hasSendableContent("", 0), false);
  assert.equal(hasSendableContent("  ", 0), false);
  assert.equal(hasSendableContent("", 1), true);
  assert.equal(hasSendableContent("hi", 0), true);
});

test("an unreadable file names the file", () => {
  assert.equal(
    unreadableRefusal("folder"),
    "folder was not added: it could not be read. Choose another file.",
  );
});

test("pasteTakesFiles adds a screenshot, a copied image and a Finder file, and keeps copied text as text", () => {
  assert.equal(pasteTakesFiles(["Files"], "", 1), true);
  assert.equal(pasteTakesFiles(["text/html", "Files"], "", 1), true);
  assert.equal(pasteTakesFiles(["text/plain", "Files"], "spec.pdf", 1), true);
  assert.equal(
    pasteTakesFiles(["text/plain", "text/html", "Files"], "A1\tB1", 1),
    false,
  );
  assert.equal(
    pasteTakesFiles(["text/plain", "text/rtf", "Files"], "Hi", 1),
    false,
  );
  assert.equal(pasteTakesFiles(["text/plain"], "hello", 0), false);
});
