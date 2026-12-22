import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";
import { pickedFolder } from "./chat-folder.service.js";

const env = isolateEnv();
test.after(() => env.cleanup());

test("a relative path, a missing folder and a file are invalid folders", async () => {
  const file = path.join(env.root, "file");
  fs.writeFileSync(file, "");
  for (const folder of [
    "relative/path",
    path.join(env.root, "missing"),
    file,
  ]) {
    await assert.rejects(pickedFolder(folder), {
      name: "ValidationError",
      code: "invalid-folder",
      details: { reason: "The folder does not exist or is not a folder." },
    });
  }
});

test("the disk root has a specific refusal", async () => {
  const reason =
    "A chat cannot run in the root folder of the disk. Pick a project folder.";
  await assert.rejects(pickedFolder(path.parse(env.root).root), {
    name: "ValidationError",
    code: "invalid-folder",
    details: { reason, message: reason },
  });
});

test("a folder and a symlink to it return the same real path", async () => {
  const folder = path.join(env.root, "project");
  const link = path.join(env.root, "link");
  fs.mkdirSync(folder);
  fs.symlinkSync(folder, link);
  const real = fs.realpathSync(folder);
  assert.equal(await pickedFolder(folder), real);
  assert.equal(await pickedFolder(link), real);
});
