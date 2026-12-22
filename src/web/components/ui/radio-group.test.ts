import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RadioGroup, RadioGroupItem } from "./radio-group.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the radio item uses an outline and token colours", () => {
  const source = readFileSync(
    new URL("./radio-group.tsx", import.meta.url),
    "utf8",
  );
  for (const token of [
    "focus-visible:outline-solid",
    "focus-visible:outline-ring",
    "border-input",
    "fill-primary",
  ])
    assert.ok(source.includes(token));
  assert.doesNotMatch(source, /focus-visible:ring-|transition-\[/);
});

test("the group marks only the default choice and disables unavailable items", () => {
  const html = renderToStaticMarkup(
    createElement(
      RadioGroup,
      { defaultValue: "keep", "aria-label": "Worktree" },
      createElement(RadioGroupItem, { value: "keep" }),
      createElement(RadioGroupItem, { value: "remove", disabled: true }),
    ),
  );
  assert.match(html, /role="radiogroup"/);
  const items = html.match(/<button[^>]+>/g) ?? [];
  assert.equal(items.length, 2);
  assert.match(items[0], /aria-checked="true"/);
  assert.match(items[1], /aria-checked="false"/);
  assert.match(items[1], / disabled=""/);
});
