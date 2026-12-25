import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("all three entry points load the same two-theme syntax rules", () => {
  const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
  for (const name of [
    "keyword",
    "string",
    "number",
    "comment",
    "title",
    "attr",
  ]) {
    assert.ok(css.includes(".hljs-" + name));
    assert.ok(css.includes("color: var(--hl-" + name + ")"));
    assert.equal(css.split("--hl-" + name + ":").length, 3);
  }
  for (const entry of ["main", "viewer-main", "gallery-main"]) {
    const source = readFileSync(
      new URL("../" + entry + ".tsx", import.meta.url),
      "utf8",
    );
    assert.match(source, /styles\/tokens\.css/);
  }
});

test("chat search distinguishes the current match", () => {
  const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
  assert.match(css, /::highlight\(chat-current\)/);
  assert.match(css, /::highlight\(chat-matches\)/);
});

test("chat tools gallery uses the session composer with the live setting", () => {
  const source = readFileSync(
    new URL("../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /#chat-tools/);
  assert.match(source, /<SendKeySetting/);
});
