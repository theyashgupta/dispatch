import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTranscriptFrom } from "./claude-transcript.js";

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

void test("a 9 MiB line between short lines reaches the caller whole with every other line", async () => {
  const long = JSON.stringify({
    type: "user",
    data: "x".repeat(9 * 1024 * 1024),
  });
  const p = file("image-line.jsonl", `first\n${long}\nlast\n`);
  const lines: string[] = [];
  let offset = 0;
  for (let reads = 0; offset < fs.statSync(p).size; reads++) {
    assert.ok(reads < 10, "the reader made no progress");
    const chunk = await readTranscriptFrom(p, offset, 4 * 1024 * 1024);
    assert.ok(chunk !== null && chunk.nextOffset > offset);
    lines.push(...chunk.lines);
    offset = chunk.nextOffset;
  }
  assert.deepEqual(
    lines.map((l) => l.length),
    [5, long.length, 4],
  );
});

void test("a complete line longer than lineMax is skipped and the offset moves past it", async () => {
  const p = file("over-cap.jsonl", "a\n" + "y".repeat(5000) + "\nb\nc\n");
  const first = await readTranscriptFrom(p, 0, 2, 64);
  assert.deepEqual(first?.lines, ["a"]);
  const skipped = await readTranscriptFrom(p, 2, 2, 64);
  assert.deepEqual(skipped?.lines, []);
  assert.equal(skipped?.nextOffset, 5003);
  const rest = await readTranscriptFrom(p, 5003, 4, 64);
  assert.deepEqual(rest?.lines, ["b", "c"]);
});

void test("a line over lineMax that is still being written does not move the offset", async () => {
  const p = file("over-cap-partial.jsonl", "z".repeat(5000));
  const chunk = await readTranscriptFrom(p, 0, 2, 64);
  assert.deepEqual(chunk?.lines, []);
  assert.equal(chunk?.nextOffset, 0);
  fs.appendFileSync(p, "\nnext\n");
  const done = await readTranscriptFrom(p, 0, 2, 64);
  assert.equal(done?.nextOffset, 5001);
  assert.deepEqual((await readTranscriptFrom(p, 5001, 2, 64))?.lines, ["next"]);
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
