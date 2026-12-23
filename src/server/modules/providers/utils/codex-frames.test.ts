import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFrame, decodeFrames } from "./codex-frames.js";

test("masked and plain frames across partial headers and payloads", () => {
  for (const size of [0, 125, 126, 65535, 65536]) {
    for (const masked of [true, false]) {
      const payload = Buffer.alloc(size, 65);
      const wire = encodeFrame(
        1,
        payload,
        masked ? Buffer.from([1, 2, 3, 4]) : undefined,
      );
      assert.equal(
        wire[1],
        (masked ? 128 : 0) + (size < 126 ? size : size < 65536 ? 126 : 127),
      );
      const read = decodeFrames(masked);
      for (const byte of wire.subarray(0, -1).subarray(0, 16))
        assert.deepEqual(read(Buffer.from([byte])), []);
      assert.deepEqual(read(wire.subarray(Math.min(16, wire.length - 1))), [
        { opcode: 1, payload },
      ]);
    }
  }
});
test("a ping between fragments leaves split UTF-8 intact", () => {
  const read = decodeFrames(false);
  assert.deepEqual(
    read(Buffer.from([1, 1, 0xc3, 137, 1, 42, 128, 1, 0xa9, 136, 0])),
    [
      { opcode: 9, payload: Buffer.from([42]) },
      { opcode: 1, payload: Buffer.from("é") },
      { opcode: 8, payload: Buffer.alloc(0) },
    ],
  );
  assert.throws(() => read(Buffer.from([128, 0])));
});
