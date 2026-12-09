import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { saveUploads } from "./session-uploads.js";

const tmp = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "session-uploads-")),
);
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A fresh worktree folder under the test root. */
function worktree(name: string): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  return dir;
}

void test("uploads land in a self-ignoring 0o700 folder under hashed safe names, mode 0o600", async () => {
  const root = worktree("ok");
  const bytes = Buffer.from("hello\n");
  const [file, again] = await saveUploads(root, [
    { name: "../../etc/pass wd.txt", bytes },
    { name: "../../etc/pass wd.txt", bytes },
  ]);
  const dir = path.join(root, ".dispatch-uploads");
  assert.equal(path.dirname(file), dir);
  assert.equal(file, again);
  assert.match(path.basename(file), /^[0-9a-f]{12}-pass_wd\.txt$/);
  assert.equal(fs.readFileSync(file, "utf8"), "hello\n");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), "*\n");
});

void test("an existing .gitignore in the folder is kept as it is", async () => {
  const root = worktree("kept");
  fs.mkdirSync(path.join(root, ".dispatch-uploads"));
  fs.writeFileSync(path.join(root, ".dispatch-uploads", ".gitignore"), "x\n");
  await saveUploads(root, [{ name: ".hidden", bytes: Buffer.from("a") }]);
  assert.equal(
    fs.readFileSync(path.join(root, ".dispatch-uploads", ".gitignore"), "utf8"),
    "x\n",
  );
  assert.ok(
    fs
      .readdirSync(path.join(root, ".dispatch-uploads"))
      .some((n) => /^[0-9a-f]{12}-hidden$/.test(n)),
  );
});

void test("a missing or relative worktree and a symlinked uploads folder are refused", async () => {
  for (const bad of ["", "relative/path"]) {
    await assert.rejects(saveUploads(bad, []), {
      name: "Error",
      message: "the session has no worktree",
    });
  }
  const root = worktree("linked");
  const outside = worktree("outside");
  fs.symlinkSync(outside, path.join(root, ".dispatch-uploads"));
  await assert.rejects(
    saveUploads(root, [{ name: "a.txt", bytes: Buffer.from("a") }]),
    /leaves the worktree/,
  );
  assert.deepEqual(fs.readdirSync(outside), []);
});

void test("a symlink planted at an upload's target is refused and never followed, a saved file is reused", async () => {
  const root = worktree("planted");
  const bytes = Buffer.from("payload\n");
  const [first] = await saveUploads(root, [{ name: "a.txt", bytes }]);
  fs.rmSync(first);
  const outside = path.join(tmp, "outside.txt");
  fs.writeFileSync(outside, "untouched\n");
  fs.symlinkSync(outside, first);
  await assert.rejects(saveUploads(root, [{ name: "a.txt", bytes }]), {
    message: "an upload path is not a plain file",
  });
  assert.equal(fs.readFileSync(outside, "utf8"), "untouched\n");
  fs.rmSync(first);
  const [saved] = await saveUploads(root, [{ name: "a.txt", bytes }]);
  const [again] = await saveUploads(root, [{ name: "a.txt", bytes }]);
  assert.equal(again, saved);
  assert.equal(fs.readFileSync(saved, "utf8"), "payload\n");
});
