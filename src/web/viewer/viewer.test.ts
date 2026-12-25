import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the viewer leaves syntax colours to the shared theme", () => {
  assert.doesNotMatch(
    readFileSync(new URL("./viewer.css", import.meta.url), "utf8"),
    /\.hljs-/,
  );
});
