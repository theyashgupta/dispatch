import assert from "node:assert/strict";
import { test } from "node:test";
import { writeClipboard } from "./clipboard.js";

test("clipboard writes preserve text and propagate write failures", async (t) => {
  const writes: string[] = [];
  const clipboard = {
    writeText(text: string) {
      writes.push(text);
      return Promise.resolve();
    },
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: clipboard,
  });
  t.after(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });
  await writeClipboard("pwd\n");
  assert.deepEqual(writes, ["pwd\n"]);
  clipboard.writeText = () => Promise.reject(new Error("Denied"));
  await assert.rejects(writeClipboard("pwd"), /Denied/);
});

test("an unavailable clipboard rejects the write", async () => {
  await assert.rejects(writeClipboard("pwd"), /Clipboard unavailable/);
});
