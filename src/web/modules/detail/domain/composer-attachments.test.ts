import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  SESSION_ATTACHMENTS_MAX,
  SESSION_ATTACHMENTS_TOTAL_BYTES,
} from "../../../../shared/session-attachments.js";
import {
  admitAttachments,
  formatBytes,
  hasSendableContent,
  pasteTakesFiles,
  toBase64,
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
    ["image"],
  );
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", /^notes\.txt was not added: only images/);
});

test("a file over the per file limit is refused with its name and the limit", () => {
  const { accepted, refusals } = admitAttachments(
    [],
    [file("big.png", PNG, SESSION_ATTACHMENT_MAX_BYTES + 1)],
  );
  assert.equal(accepted.length, 0);
  assert.deepEqual(refusals, [
    "big.png was not added: each file can be at most 5 MB.",
  ]);
});

test("the count limit counts held files and files accepted in the same batch", () => {
  const held = Array.from({ length: SESSION_ATTACHMENTS_MAX - 1 }, () => ({
    size: 1,
  }));
  const { accepted, refusals } = admitAttachments(held, [
    file("one.txt", TEXT),
    file("two.txt", TEXT),
  ]);
  assert.deepEqual(
    accepted.map((a) => a.name),
    ["one.txt"],
  );
  assert.deepEqual(refusals, [
    "two.txt was not added: a message can carry at most 5 files.",
  ]);
});

test("the total limit counts held files and earlier files of the batch", () => {
  const half = SESSION_ATTACHMENTS_TOTAL_BYTES / 2;
  const { accepted, refusals } = admitAttachments(
    [{ size: half }],
    [file("a.txt", TEXT, half), file("b.txt", TEXT, 1)],
  );
  assert.deepEqual(
    accepted.map((a) => a.name),
    ["a.txt"],
  );
  assert.deepEqual(refusals, [
    "b.txt was not added: the files of one message can be at most 10 MB together.",
  ]);
});

test("formatBytes reads as B, KB and MB", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(12 * 1024), "12 KB");
  assert.equal(formatBytes(1.5 * 1024 * 1024), "1.5 MB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5 MB");
  assert.equal(formatBytes(12 * 1024 * 1024), "12 MB");
});

test("toBase64 matches Buffer for small and multi chunk input", () => {
  assert.equal(toBase64(TEXT), "aGVsbG8=");
  const big = new Uint8Array(SESSION_ATTACHMENT_MAX_BYTES).map(
    (_, i) => i % 251,
  );
  assert.equal(toBase64(big), Buffer.from(big).toString("base64"));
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
    "folder was not added: it could not be read.",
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
