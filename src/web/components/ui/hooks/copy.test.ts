import assert from "node:assert/strict";
import { test } from "node:test";
import type { Element } from "hast";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { copySource, createCopyFeedback, type CopyStatus } from "./copy.js";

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
  assert.deepEqual(writes, ["\tfirst", "\tfirst\n```\n"]);
});

test("command copy preserves a trailing newline and omits the displayed prompt", async () => {
  const writes: string[] = [];
  await copySource(
    { command: "echo $HOME\n" },
    {
      writeText: (value) => {
        writes.push(value);
        return Promise.resolve();
      },
    },
  );
  assert.deepEqual(writes, ["echo $HOME\n"]);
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

test("copy feedback lasts exactly two seconds and unmount cancels the reset", async ({
  mock,
}) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let status: CopyStatus | null = null;
  const feedback = createCopyFeedback((value) => {
    status = value;
  });
  const source = { command: "pwd" };
  const clipboard = { writeText: () => Promise.resolve() };
  assert.equal(status, null);
  await feedback.copy(source, clipboard);
  assert.equal(status, "Copied");
  mock.timers.tick(1999);
  assert.equal(status, "Copied");
  mock.timers.tick(1);
  assert.equal(status, null);

  await feedback.copy(source, clipboard);
  feedback.cancel();
  mock.timers.tick(2000);
  assert.equal(status, "Copied");
});

test("a rejected write shows temporary failure feedback", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let status: CopyStatus | null = null;
  const feedback = createCopyFeedback((value) => {
    status = value;
  });
  await feedback.copy(
    { command: "pwd" },
    {
      writeText: () => Promise.reject(new Error("Denied")),
    },
  );
  assert.equal(status, "Copy failed");
  mock.timers.tick(2000);
  assert.equal(status, null);
});

async function copiedText(pre: Element) {
  const writes: string[] = [];
  await copySource(pre, {
    writeText: (value) => {
      writes.push(value);
      return Promise.resolve();
    },
  });
  assert.equal(writes.length, 1);
  return writes[0];
}

test("nested highlight spans preserve text in source order", async () => {
  function element(tagName: string, ...children: Element["children"]): Element {
    return { type: "element", tagName, properties: {}, children };
  }
  const code = element(
    "code",
    element("span", { type: "text", value: "echo" }),
    { type: "text", value: " " },
    element("span", element("span", { type: "text", value: "$HOME" })),
    { type: "text", value: "\n" },
  );
  assert.equal(await copiedText(element("pre", code)), "echo $HOME");
});

function markdownBlock(source: string) {
  const blocks: Element[] = [];
  const components: Components = {
    pre: ({ node }) => {
      assert.ok(node);
      blocks.push(node);
      return null;
    },
  };
  renderToStaticMarkup(
    createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm],
      skipHtml: true,
      components,
      children: source,
    }),
  );
  assert.equal(blocks.length, 1);
  const block = blocks[0];
  assert.ok(block);
  return block;
}

test("a fenced command copies without the renderer's final newline", async () => {
  assert.equal(await copiedText(markdownBlock("```sh\npwd\n```")), "pwd");
});

test("a list fence keeps indentation within the code", async () => {
  const pre = markdownBlock(
    "- Run\n\n  ```sh\n  if true; then\n    pwd\n  fi\n  ```",
  );
  assert.equal(await copiedText(pre), "if true; then\n  pwd\nfi");
});

test("a quoted fence keeps blank lines without quote markers", async () => {
  const pre = markdownBlock("> ```sh\n> pwd\n>\n> ls\n> ```");
  assert.equal(await copiedText(pre), "pwd\n\nls");
});

test("each copy attempt emits one nonempty status for announcement", async ({
  mock,
}) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const announcements: CopyStatus[] = [];
  const feedback = createCopyFeedback((status) => {
    if (status !== null) announcements.push(status);
  });
  const source = { command: "pwd" };
  await feedback.copy(source, { writeText: () => Promise.resolve() });
  mock.timers.tick(2000);
  await feedback.copy(source, {
    writeText: () => Promise.reject(new Error("Denied")),
  });
  mock.timers.tick(2000);
  assert.deepEqual(announcements, ["Copied", "Copy failed"]);
});
