import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOKEN_HUE, fileIcon } from "./file-icon.js";

void test("a known extension resolves to its own symbol and hue", () => {
  const ts = fileIcon("src/web/app.ts");
  assert.equal(ts.token, "typescript");
  assert.equal(ts.hue, "blue");
  assert.equal(ts.viewBox, "0 0 16 16");
  assert.match(ts.body, /<path /);
  assert.equal(fileIcon("README.md").hue, "green");
  assert.equal(fileIcon(".github/workflows/ci.yml").hue, "red");
});

void test("an unknown or missing extension falls back to the gray file", () => {
  for (const path of ["notes.unknownext", "LICENSE", ""]) {
    const icon = fileIcon(path);
    assert.equal(icon.hue, "gray", path);
    assert.notEqual(icon.body, "", path);
  }
});

void test("the symbol markup carries no color, so the hue token alone paints it", () => {
  for (const path of [
    "a.ts",
    "a.tsx",
    "a.json",
    "a.py",
    "Dockerfile",
    "a.png",
  ]) {
    assert.doesNotMatch(fileIcon(path).body, /#[0-9a-f]{3,8}\b/i, path);
  }
});

void test("every hue has a token in both themes", () => {
  const css = readFileSync(
    new URL("../../styles/tokens.css", import.meta.url),
    "utf8",
  );
  const light = css.slice(css.indexOf(':root[data-theme="light"]'));
  for (const path of ["a.ts", "a.md", "a.json", "a.py", "a.yml", "x"]) {
    const name = `--icon-${fileIcon(path).hue}:`;
    assert.ok(css.indexOf(name) < css.indexOf(':root[data-theme="light"]'));
    assert.ok(light.includes(name), name);
  }
});

void test("the hue table equals the per-type colors of the package stylesheet", () => {
  const style = readFileSync(
    new URL("style.js", import.meta.resolve("@pierre/trees")),
    "utf8",
  );
  const expected = Object.fromEntries(
    [
      ...style.matchAll(
        /--trees-file-icon-color-([a-z]+): var\(\s*--trees-file-icon-[a-z]+,\s*var\(--trees-icon-([a-z]+)\)/g,
      ),
    ]
      .filter((m) => m[1] !== "default" && m[1] !== "text")
      .map((m) => [m[1], m[2]]),
  );
  assert.ok(Object.keys(expected).length > 40);
  assert.deepEqual(TOKEN_HUE, expected);
});
