import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

const helper = "tests/visual/shot.ts";

function directSnapshots(file, source) {
  const failures = [];
  for (const [index, line] of source.split("\n").entries()) {
    for (const match of line.matchAll(
      /\b(?:toHaveScreenshot|toMatchSnapshot)\b/g,
    )) {
      failures.push(
        `${file}:${index + 1}: ${match[0]} bypasses the splash wait. Use expectShot from ./shot.js.`,
      );
    }
  }
  return failures;
}

void test("the guard reports both snapshot matchers with their line numbers", () => {
  const sample = [
    "await expectShot(page, 'ready.png');",
    "await expect(page).toHaveScreenshot('early.png');",
    "expect(image).toMatchSnapshot('early.png');",
  ].join("\n");
  const failures = directSnapshots("sample.ts", sample);
  assert.equal(failures.length, 2);
  assert.match(failures[0], /^sample\.ts:2: toHaveScreenshot/);
  assert.match(failures[1], /^sample\.ts:3: toMatchSnapshot/);
});

void test("visual snapshots use the shared splash wait", () => {
  const failures = globSync("tests/visual/**/*.ts")
    .filter((file) => file !== helper)
    .flatMap((file) => directSnapshots(file, readFileSync(file, "utf8")));
  assert.deepEqual(failures, [], failures.join("\n"));
});

void test("the screenshot helper waits for the splash to leave the DOM", () => {
  const splash = readFileSync("src/web/components/splash/Splash.tsx", "utf8");
  assert.match(splash, /<div\s+[^>]*data-slot="splash"/);
  const source = readFileSync(helper, "utf8");
  assert.match(
    source,
    /await expect\(\s*page\.locator\("\[data-slot=splash\]"\),?\s*\)\s*\.toHaveCount\(0\)/,
  );
  assert.match(source, /await startScreenGone\(page\)/);
});
