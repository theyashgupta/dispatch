import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { resolveBinaryPath, resolveWithPrefixes } from "./resolve-binary.js";

function setup(t: TestContext) {
  const bin = mkdtempSync(resolve(".bin"));
  const prefix = mkdtempSync(resolve(".install"));
  const previous = process.env.PATH;
  t.after(() => {
    process.env.PATH = previous;
    for (const dir of [bin, prefix])
      rmSync(dir, { recursive: true, force: true });
  });
  symlinkSync("/usr/bin/which", resolve(bin, "which"));
  process.env.PATH = bin;
  return { bin, prefix };
}

test("only resolveWithPrefixes finds an executable outside PATH", async (t) => {
  const { prefix } = setup(t);
  const file = resolve(prefix, "fixture-cli");
  writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
  assert.equal(await resolveBinaryPath("fixture-cli"), null);
  assert.equal(await resolveWithPrefixes("fixture-cli", [prefix]), file);
});

test("an executable absent from PATH and the supplied folders is missing", async (t) => {
  const { prefix } = setup(t);
  assert.equal(await resolveWithPrefixes("fixture-cli", [prefix]), null);
});

test("PATH takes precedence over known folders", async (t) => {
  const { bin, prefix } = setup(t);
  for (const dir of [bin, prefix])
    writeFileSync(resolve(dir, "fixture-cli"), "#!/bin/sh\n", { mode: 0o755 });
  assert.equal(
    await resolveWithPrefixes("fixture-cli", [prefix]),
    resolve(bin, "fixture-cli"),
  );
});
