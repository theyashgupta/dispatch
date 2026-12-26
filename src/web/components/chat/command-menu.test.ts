import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BUILTIN_COMMANDS,
  commandOptionId,
} from "../../../shared/chat-commands.js";
import { CommandMenu, FileMenu } from "./CommandMenu.js";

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

test("file menu reports loading, error and empty results", () => {
  for (const [files, message] of [
    [undefined, "Searching"],
    [null, "Could not load"],
    [[], "No matching files or folders."],
  ] as const) {
    const out = renderToStaticMarkup(
      createElement(FileMenu, {
        id: "f",
        files,
        activeIndex: 0,
        onPick: () => undefined,
      }),
    );
    assert.ok(out.includes(message));
    assert.doesNotMatch(out, /role="listbox"[^>]*>\s*<div role="status"/);
    assert.doesNotMatch(out, /role="option"/);
  }
});
test("a folder has a slash and long file paths can truncate in a scrollable menu", () => {
  const out = renderToStaticMarkup(
    createElement(FileMenu, {
      id: "f",
      files: [
        { path: "src", kind: "directory" },
        { path: "x".repeat(200), kind: "file" },
      ],
      activeIndex: 1,
      onPick: () => undefined,
    }),
  );
  assert.match(out, /src\//);
  assert.match(out, /truncate/);
  assert.ok(out.includes('aria-label="' + "x".repeat(200) + '"'));
  assert.ok(out.includes('title="src/"'));
  assert.match(out, /overflow-y-auto/);
  assert.match(out, /id="f-option-1"[^>]*aria-selected="true"/);
});
