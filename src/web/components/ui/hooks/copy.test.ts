import assert from "node:assert/strict";
import { test } from "node:test";
import type { Element } from "hast";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  createCopyFeedback,
  type CopySource,
  type CopyStatus,
} from "./copy.js";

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
  assert.equal(await copiedText(pre), "\tfirst");
  code.children.push({ type: "text", value: "```\n\n" });
  assert.equal(await copiedText(pre), "\tfirst\n```\n");
});

test("command copy preserves a trailing newline and omits the displayed prompt", async () => {
  assert.equal(await copiedText({ command: "echo $HOME\n" }), "echo $HOME\n");
});

test("plain text is copied verbatim", async () => {
  assert.equal(await copiedText(" 123456\n"), " 123456\n");
});

test("copy feedback lasts exactly two seconds and unmount cancels the reset", async ({
  mock,
}) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let status: CopyStatus | null = null;
  const feedback = createCopyFeedback(
    (value) => {
      status = value;
    },
    () => Promise.resolve(),
  );
  const source = { command: "pwd" };
  assert.equal(status, null);
  await feedback.copy(source);
  assert.equal(status, "Copied");
  mock.timers.tick(1999);
  assert.equal(status, "Copied");
  mock.timers.tick(1);
  assert.equal(status, null);

  await feedback.copy(source);
  feedback.cancel();
  mock.timers.tick(2000);
  assert.equal(status, "Copied");
});

test("a rejected write shows temporary failure feedback", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let status: CopyStatus | null = null;
  const feedback = createCopyFeedback(
    (value) => {
      status = value;
    },
    () => Promise.reject(new Error("Denied")),
  );
  await feedback.copy({ command: "pwd" });
  assert.equal(status, "Copy failed");
  mock.timers.tick(2000);
  assert.equal(status, null);
});

async function copiedText(source: CopySource | string) {
  const writes: string[] = [];
  const feedback = createCopyFeedback(
    () => {},
    (value) => {
      writes.push(value);
      return Promise.resolve();
    },
  );
  await feedback.copy(source);
  feedback.cancel();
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
  const feedback = createCopyFeedback(
    (status) => {
      if (status !== null) announcements.push(status);
    },
    (text) =>
      text === "pwd" ? Promise.resolve() : Promise.reject(new Error("Denied")),
  );
  await feedback.copy("pwd");
  mock.timers.tick(2000);
  await feedback.copy("ls");
  mock.timers.tick(2000);
  assert.deepEqual(announcements, ["Copied", "Copy failed"]);
});

test("the shared writer reports failure without a browser clipboard", async () => {
  const statuses: (CopyStatus | null)[] = [];
  const feedback = createCopyFeedback((status) => statuses.push(status));
  await feedback.copy("pwd");
  feedback.cancel();
  assert.deepEqual(statuses, [null, "Copy failed"]);
});
