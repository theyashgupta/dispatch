import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatToolDetail } from "./ChatToolRow.js";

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
