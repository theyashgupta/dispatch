import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatToolDetail, ChatToolRow } from "./ChatToolRow.js";

test("a bash detail shows the prompt and one command button", () => {
  const out = renderToStaticMarkup(
    createElement(ChatToolDetail, {
      detail: { kind: "bash", command: "pwd" },
      result: { text: "/home", isError: false, truncated: false },
    }),
  );
  assert.match(out, /\$ pwd<\/pre>/);
  assert.match(out, /aria-label="Copy command"/);
  assert.equal(out.match(/<button /g)?.length, 1);
});

test("a running command has a short single line label and keeps the full command in its detail", () => {
  const command = "npm test " + "x".repeat(400) + "\necho done";
  const detail = { kind: "bash" as const, command };
  const html = renderToStaticMarkup(
    createElement(ChatToolRow, {
      running: true,
      event: { type: "tool", name: "Bash", summary: "Test", detail },
    }),
  );
  assert.match(html, /Bash npm test x{1,160}…</);
  assert.match(html, /truncate/);
  assert.ok(
    renderToStaticMarkup(createElement(ChatToolDetail, { detail })).includes(
      command,
    ),
  );
});
