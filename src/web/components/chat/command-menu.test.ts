import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BUILTIN_COMMANDS,
  commandOptionId,
} from "../../../shared/chat-commands.js";
import { CommandMenu } from "./CommandMenu.js";

const render = (activeIndex: number) =>
  renderToStaticMarkup(
    createElement(CommandMenu, {
      id: "m",
      items: BUILTIN_COMMANDS.slice(0, 3),
      activeIndex,
      onPick: () => undefined,
    }),
  );

test("the menu is a listbox with one option row per command", () => {
  const out = render(1);
  assert.match(out, /role="listbox"/);
  assert.equal(out.match(/role="option"/g)?.length, 3);
  assert.match(out, />\/clear</);
  assert.match(out, /Clear the context and keep this chat/);
});

test("only the active row is selected, and its id is the one the textarea names", () => {
  const out = render(1);
  assert.equal(out.match(/aria-selected="true"/g)?.length, 1);
  assert.match(
    out,
    new RegExp(`id="${commandOptionId("m", 1)}"[^>]*aria-selected="true"`),
  );
});
