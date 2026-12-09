import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTranscriptFrom } from "./transcript.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-read-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Write a temp file and return its path. */
function file(name: string, content: string | Buffer): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

void test("reads complete lines and leaves a partial last line for the next read", async () => {
  const p = file("partial.jsonl", "one\ntwo\nthr");
  const chunk = await readTranscriptFrom(p, 0, 1024);
  const ino = fs.statSync(p).ino;
  assert.deepEqual(chunk, {
    lines: ["one", "two"],
    starts: [0, 4],
    nextOffset: 8,
    size: 11,
    ino,
  });
  fs.appendFileSync(p, "ee\n");
  assert.deepEqual(await readTranscriptFrom(p, 8, 1024), {
    lines: ["three"],
    starts: [8],
    nextOffset: 14,
    size: 14,
    ino,
  });
  assert.deepEqual(await readTranscriptFrom(p, 14, 1024), {
    lines: [],
    starts: [],
    nextOffset: 14,
    size: 14,
    ino,
  });
});

void test("a chunk ends at the last newline within maxBytes", async () => {
  const p = file("chunks.jsonl", "aa\nbb\ncc\n");
  const ino = fs.statSync(p).ino;
  assert.deepEqual(await readTranscriptFrom(p, 0, 5), {
    lines: ["aa"],
    starts: [0],
    nextOffset: 3,
    size: 9,
    ino,
  });
  assert.deepEqual(await readTranscriptFrom(p, 3, 5), {
    lines: ["bb"],
    starts: [3],
    nextOffset: 6,
    size: 9,
    ino,
  });
});

void test("a line longer than maxBytes is read whole instead of stalling", async () => {
  const p = file("long.jsonl", "x".repeat(100) + "\nshort\n");
  const chunk = await readTranscriptFrom(p, 0, 8);
  assert.deepEqual(chunk?.lines, ["x".repeat(100), "short"]);
  assert.equal(chunk?.nextOffset, 107);
});

void test("a multibyte character split by the chunk boundary decodes intact", async () => {
  const p = file("utf8.jsonl", Buffer.from("héllo\nwörld\n", "utf8"));
  const first = await readTranscriptFrom(p, 0, 9);
  assert.deepEqual(first?.lines, ["héllo"]);
  const second = await readTranscriptFrom(p, first.nextOffset, 9);
  assert.deepEqual(second?.lines, ["wörld"]);
});

void test("an unreadable file resolves null", async () => {
  assert.equal(
    await readTranscriptFrom(path.join(dir, "missing.jsonl"), 0, 10),
    null,
  );
});

void test("line starts are byte offsets, not character offsets", async () => {
  const p = file("bytes.jsonl", "\u00e9\u00e9\nb\n\u20ac\n");
  const chunk = await readTranscriptFrom(p, 0, 1024);
  assert.deepEqual(chunk?.lines, ["\u00e9\u00e9", "b", "\u20ac"]);
  assert.deepEqual(chunk?.starts, [0, 5, 7]);
});
