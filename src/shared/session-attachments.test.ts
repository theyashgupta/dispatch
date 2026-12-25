import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanUploadName,
  pendingAttachments,
  attachmentDraft,
  safeAttachmentName,
  sniffAttachment,
} from "./session-attachments.js";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p)] : p)),
  );

test("sniffAttachment reads the type from the bytes", () => {
  assert.equal(
    sniffAttachment(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))
      ?.mime,
    "image/png",
  );
  assert.equal(sniffAttachment(bytes([0xff, 0xd8, 0xff, 0xe0]))?.ext, "jpg");
  assert.equal(sniffAttachment(bytes("GIF89a"))?.ext, "gif");
  assert.equal(
    sniffAttachment(bytes("RIFF", [0, 0, 0, 0], "WEBP"))?.ext,
    "webp",
  );
  assert.equal(sniffAttachment(bytes("%PDF-1.7"))?.kind, "pdf");
  assert.equal(sniffAttachment(bytes("hello\nworld"))?.kind, "text");
});

test("sniffAttachment refuses empty files and preserves binary extensions", () => {
  assert.equal(sniffAttachment(new Uint8Array()), null);
  const binary = sniffAttachment(bytes("MZ", [0x90, 0, 3]));
  assert.ok(binary);
  assert.equal(safeAttachmentName("a.zip", binary), "a.zip");
  assert.equal(binary.mime, "application/octet-stream");
  assert.equal(sniffAttachment(bytes([0xc3, 0x28]))?.kind, "file");
});

test("safeAttachmentName keeps the base name and never a folder", () => {
  assert.equal(safeAttachmentName("../../etc/passwd"), "passwd");
  assert.equal(safeAttachmentName("C:\\x\\a b.png"), "a_b.png");
  assert.equal(safeAttachmentName(".env"), "env");
  assert.equal(safeAttachmentName("..."), "file");
});

test("safeAttachmentName takes the extension from the sniffed type and keeps it past the cut", () => {
  const text = { kind: "text", ext: "txt", mime: "text/plain" } as const;
  const png = { kind: "image", ext: "png", mime: "image/png" } as const;
  assert.equal(safeAttachmentName("notes.png", text), "notes.txt");
  assert.equal(safeAttachmentName("main.ts", text), "main.ts");
  assert.equal(safeAttachmentName("README", text), "README.txt");
  assert.equal(safeAttachmentName("shot.txt", png), "shot.png");
  assert.equal(
    safeAttachmentName("photo.JPEG", {
      kind: "image",
      ext: "jpg",
      mime: "image/jpeg",
    }),
    "photo.jpeg",
  );
  const long = safeAttachmentName(`${"a".repeat(200)}.txt`, text);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".txt"));
});

test("pending uploads use the bytes for type and omit their data", () => {
  assert.deepEqual(
    pendingAttachments([{ name: "pic.svg", data: "PHN2Zy8+" }]),
    [
      {
        name: "pic.svg",
        id: "pending-0",
        kind: "text",
        mime: "text/plain",
        size: 6,
      },
    ],
  );
});

test("only pictures have separate composer previews", () => {
  const draft = attachmentDraft([
    { name: "one.svg", data: "PHN2Zy8+" },
    { name: "two.gif", data: "R0lGODlh" },
  ]);
  assert.deepEqual(draft.previews, {
    "pending-1": "data:image/gif;base64,R0lGODlh",
  });
  assert.ok(!JSON.stringify(draft.attachments).includes("R0lGODlh"));
});

test("F3 keeps the basename and removes controls and repeated dots", () => {
  assert.equal(
    cleanUploadName("../Invoice Acme Inc..pdf"),
    "Invoice Acme Inc.pdf",
  );
  assert.equal(
    cleanUploadName("one\\wait...\u000fwhat\u008f.txt"),
    "wait.what.txt",
  );
});
