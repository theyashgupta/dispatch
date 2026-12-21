import assert from "node:assert/strict";
import { test } from "node:test";
import type { Element } from "hast";
import { copySource } from "./copy.js";

test("copy reads current code text including tabs, fences and trailing newlines", async () => {
  const code: Element = {
    type: "element",
    tagName: "code",
    properties: { className: ["language-md"] },
    children: [{ type: "text", value: "\tfirst\n" }],
  };
  const pre: Element = {
    type: "element",
    tagName: "pre",
    properties: {},
    children: [code],
  };
  const writes: string[] = [];
  const clipboard = {
    writeText: (value: string) => {
      writes.push(value);
      return Promise.resolve();
    },
  };
  assert.equal(await copySource(pre, clipboard), "Copied");
  code.children.push({ type: "text", value: "```\n\n" });
  assert.equal(await copySource(pre, clipboard), "Copied");
  assert.deepEqual(writes, ["\tfirst\n", "\tfirst\n```\n\n"]);
});

test("command copy omits the displayed shell prompt", async () => {
  const writes: string[] = [];
  await copySource(
    { command: "echo $HOME" },
    {
      writeText: (value) => {
        writes.push(value);
        return Promise.resolve();
      },
    },
  );
  assert.deepEqual(writes, ["echo $HOME"]);
});

test("missing and rejected clipboard writes report failure", async () => {
  const source = { command: "pwd" };
  assert.equal(await copySource(source, undefined), "Copy failed");
  assert.equal(
    await copySource(source, {
      writeText: () => Promise.reject(new Error("Denied")),
    }),
    "Copy failed",
  );
});
