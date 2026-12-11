import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { loadGoldenSet } from "./golden-set.js";

const schema = z.strictObject({
  id: z.string(),
  path: z.string(),
  expected: z.strictObject({ n: z.number() }),
});

/**
 * Write a manifest and the given path files into a new temp folder.
 */
function goldenDir(files: Record<string, unknown>, paths = ["one"]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-"));
  const manifest = {
    version: "1.0.0",
    paths,
    notes: [{ version: "1.0.0", change: "first set" }],
  };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  for (const [name, body] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(body));
  }
  return dir;
}

void test("loadGoldenSet returns the version and the cases in path order", () => {
  const dir = goldenDir(
    {
      one: [{ id: "one/a", path: "one", expected: { n: 1 } }],
      two: [{ id: "two/a", path: "two", expected: { n: 2 } }],
    },
    ["two", "one"],
  );
  const set = loadGoldenSet(dir, schema);
  assert.equal(set.version, "1.0.0");
  assert.deepEqual(
    set.cases.map((c) => c.id),
    ["two/a", "one/a"],
  );
});

void test("loadGoldenSet fails on a missing expected field", () => {
  const dir = goldenDir({ one: [{ id: "one/a", path: "one", expected: {} }] });
  assert.throws(() => loadGoldenSet(dir, schema));
});

void test("loadGoldenSet fails on an unknown field", () => {
  const dir = goldenDir({
    one: [{ id: "one/a", path: "one", expected: { n: 1, extra: true } }],
  });
  assert.throws(() => loadGoldenSet(dir, schema));
});

void test("loadGoldenSet fails on a duplicate id", () => {
  const item = { id: "one/a", path: "one", expected: { n: 1 } };
  const dir = goldenDir({ one: [item, item] });
  assert.throws(() => loadGoldenSet(dir, schema), /duplicate case id/);
});

void test("loadGoldenSet fails on a missing path file", () => {
  const dir = goldenDir({}, ["one"]);
  assert.throws(() => loadGoldenSet(dir, schema), /missing golden file/);
});

void test("loadGoldenSet fails on a file that is not a manifest path", () => {
  const dir = goldenDir({
    one: [{ id: "one/a", path: "one", expected: { n: 1 } }],
    stray: [],
  });
  assert.throws(() => loadGoldenSet(dir, schema), /not a path/);
});

void test("loadGoldenSet fails on a case in the file of another path", () => {
  const dir = goldenDir({
    one: [{ id: "two/a", path: "two", expected: { n: 1 } }],
  });
  assert.throws(() => loadGoldenSet(dir, schema), /has path two/);
});
