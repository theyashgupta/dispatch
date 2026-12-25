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

test("a lazy upload reads one file at a time and keeps binary extensions", async () => {
  const root = worktree("binary");
  const type = {
    kind: "file" as const,
    mime: "application/octet-stream",
    ext: "",
  };
  const paths = await saveUploads(root, [
    {
      name: "first.zip",
      type,
      bytes: () => Promise.resolve(Buffer.from([1, 0])),
    },
    {
      name: "second.BIN",
      type,
      bytes: () => {
        assert.ok(
          fs
            .readdirSync(path.join(root, ".dispatch-uploads"))
            .some((name) => name.endsWith("first.zip")),
        );
        return Promise.resolve(Buffer.from([2, 0]));
      },
    },
  ]);
  assert.ok(paths[1].endsWith("second.BIN"));
});

test("G1 concurrent saves publish complete files and repair damaged targets", async () => {
  const root = worktree("concurrent");
  const files = [{ name: "same", bytes: Buffer.from("complete") }];
  const [[target], [other]] = await Promise.all([
    saveUploads(root, files),
    saveUploads(root, files),
  ]);
  assert.equal(target, other);
  fs.truncateSync(target, 1);
  assert.deepEqual(await saveUploads(root, files), [target]);
  assert.equal(fs.readFileSync(target, "utf8"), "complete");
  fs.writeFileSync(target, "mistaken");
  assert.deepEqual(await saveUploads(root, files), [target]);
  assert.equal(fs.readFileSync(target, "utf8"), "complete");
  assert.deepEqual(fs.readdirSync(path.dirname(target)).sort(), [
    ".gitignore",
    path.basename(target),
  ]);
});
