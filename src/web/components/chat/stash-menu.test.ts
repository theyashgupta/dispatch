import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StashMenu } from "./StashMenu.js";
import { stashEntry } from "./composer-stash.js";
test("only a populated stash shows a badge", () => {
  const render = (count: number) =>
    renderToStaticMarkup(
      createElement(StashMenu, {
        entries: Array.from({ length: count }, () => stashEntry("saved", [])),
        open: false,
        onOpen: () => undefined,
        onTake: () => undefined,
      }),
    );
  assert.doesNotMatch(render(0), /Stashed prompts/);
  assert.match(render(2), /Stashed prompts: 2/);
});
