import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, MarkdownArrival } from "./Markdown.js";

const html = (source: string) =>
  renderToStaticMarkup(createElement(Markdown, { source }));

test("a hash route renders a same-tab anchor", () => {
  const out = html("[Open Billing](#/boards/BILLIN)");
  assert.match(out, /<a href="#\/boards\/BILLIN"/);
  assert.doesNotMatch(out, /target=/);
});

test("http, https and mailto anchors keep their rules", () => {
  assert.match(
    html("[a](https://example.test)"),
    /href="https:\/\/example.test" target="_blank" rel="noopener noreferrer"/,
  );
  const mail = html("[m](mailto:a@example.test)");
  assert.match(mail, /href="mailto:a@example.test"/);
  assert.doesNotMatch(mail, /target=/);
});

test("any other href renders as plain text", () => {
  for (const href of [
    "javascript:alert(1)",
    "data:text/html,x",
    "/boards/ENG",
    "#section",
    "ftp://example.test",
  ]) {
    const out = html(`[click](${href})`);
    assert.doesNotMatch(out, /<a /, href);
    assert.match(out, /<span>click<\/span>/, href);
  }
});

test("text in a code span never becomes a link or markup", () => {
  for (const name of [
    "[click](javascript:alert(1)) **bold** https://evil.test <b>x</b>",
    "www.evil.example",
    "x [x](https://evil.example)",
  ]) {
    const out = html(
      `Created board \`${name}\` with key EVIL. [Open \`${name}\`](#/boards/EVIL)`,
    );
    assert.equal((out.match(/<a /g) ?? []).length, 1, name);
    assert.match(out, /<a href="#\/boards\/EVIL"/, name);
    assert.doesNotMatch(out, /<(strong|b|img)[ >]/, name);
  }
});

test("each code block has a named button and a polite status outside the pre", () => {
  const out = html("```js\nx\n```\n\n````\n```\n````");
  assert.equal(
    out.match(/<button [^>]*type="button"[^>]*aria-label="Copy code"/g)?.length,
    2,
  );
  assert.equal(out.match(/role="status"/g)?.length, 2);
  for (const [block] of out.matchAll(/<pre[^>]*>.*?<\/pre>/gs))
    assert.doesNotMatch(block, /<button/);
});

test("inline code has no copy button", () => {
  assert.doesNotMatch(html("Run `pwd` here."), /<button/);
});

test("streamed blocks render like the whole document even with an open fence", () => {
  for (const source of [
    "# Title\n\nFirst **part**\n\nLast",
    "First\n\n~~~ts\nconst x = 1\n\n" + "x".repeat(4000),
    "Intro\n\n- one\n\n- two\n\nEnd",
    "[link][ref]\n\n[ref]: https://example.test",
    "Intro\n\n~~~\nbody\n~~~\n\nAfter",
  ]) {
    const split = renderToStaticMarkup(
      createElement(Markdown, { source, streaming: true }),
    );
    assert.equal(split, html(source));
  }
});

test("only a known language fence gets syntax spans, even before closing", () => {
  const code = "const point = 42";
  for (const streaming of [true, false]) {
    const out = renderToStaticMarkup(
      createElement(Markdown, { source: "~~~ts\n" + code, streaming }),
    );
    assert.match(out, /hljs-keyword">const/);
    assert.match(out, /hljs-number">42/);
  }
  for (const lang of ["", "unknown-language"])
    assert.doesNotMatch(html("~~~" + lang + "\n" + code), /hljs-keyword/);
});

test("each Markdown processor gets the same prebuilt highlight transformer", () => {
  const source = readFileSync(
    new URL("./Markdown.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /^const highlight = rehypeHighlight\(\);/m);
  assert.match(source, /^const rehypePlugins = \[\(\) => highlight\];/m);
  assert.match(source, /rehypePlugins=\{rehypePlugins\}/);
});

test("an arriving answer exposes its block container without changing Markdown structure", () => {
  const source = "First\n\nSecond";
  const out = renderToStaticMarkup(
    createElement(
      MarkdownArrival.Provider,
      { value: "new" },
      createElement(Markdown, { source, streaming: true }),
    ),
  );
  assert.match(out, /data-arriving/);
  assert.doesNotMatch(html(source), /data-arriving/);
  assert.equal(out.match(/<p /g)?.length, 2);
});

test("the Markdown component has no declaration comment", () => {
  const source = readFileSync(
    new URL("./Markdown.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /\*\/\s*export function Markdown\(/);
});
