import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadFindBar } from "./ThreadFindBar.js";
test("mounting a chat leaves find closed until requested", () => {
  assert.equal(
    renderToStaticMarkup(
      createElement(ThreadFindBar, { root: createRef<HTMLDivElement>() }),
    ),
    "",
  );
});
