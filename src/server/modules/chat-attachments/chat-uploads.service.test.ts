import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { stageUpload, readUpload, reserveUpload } =
  await import("./chat-uploads.service.js");

test("S4 two independent uploads survive reuse and expire on disk", async () => {
  const bytes = Buffer.from([0, 1]);
  const first = await stageUpload("one.zip", bytes);
  const second = await stageUpload("one.zip", bytes);
  assert.notEqual(first.uploadId, second.uploadId);
  assert.match(first.uploadId, /^[0-9a-f]{32}$/);
  assert.equal(first.kind, "file");
  const file = path.join(env.dispatchDir, "chat-uploads", first.uploadId);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readUpload(first.uploadId), bytes);
  assert.deepEqual(await readUpload(first.uploadId), bytes);
  await fs.utimes(file, 1, 1);
  for (const id of [first.uploadId, "../config.json", crypto.randomUUID()])
    await assert.rejects(readUpload(id), { code: "invalid-attachment" });
  await stageUpload("new", bytes);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  assert.deepEqual(await readUpload(second.uploadId), bytes);
});

test("large images leave room for smaller inline images", async () => {
  const { inlineImageBudget } = await import("./chat-uploads.service.js");
  const fits = inlineImageBudget();
  const limit = 5 * 1024 * 1024;
  assert.equal(fits(limit + 1), false);
  assert.ok(fits(limit));
  assert.ok(fits(limit));
  assert.equal(fits(1), false);
});

test("S3 the staged path contains only the generated id", async () => {
  const { uploadId } = await stageUpload("a file.zip", Buffer.from("hello"));
  const dir = path.join(env.dispatchDir, "chat-uploads");
  assert.equal(await fs.readFile(path.join(dir, uploadId), "utf8"), "hello");
  await assert.rejects(fs.stat(path.join(dir, "a file.zip")), {
    code: "ENOENT",
  });
});

test("S4 another folder, symlinks and malformed ids cannot select a file", async () => {
  const id = "b".repeat(32);
  const outside = path.join(env.root, id);
  await fs.writeFile(outside, "outside");
  await assert.rejects(readUpload(id), { code: "invalid-attachment" });
  const dir = path.join(env.dispatchDir, "chat-uploads");
  await fs.mkdir(dir, { recursive: true });
  await fs.symlink(outside, path.join(dir, id));
  for (const value of [id, "../" + id, "", id + "0"])
    await assert.rejects(readUpload(value), {
      details: {
        expiredUploadId: value,
        reason: "Upload expired. Retry the upload.",
      },
    });
});

test("F5 a partial write releases its file and reservation", async (t) => {
  const slot = await reserveUpload(5);
  const write = fs.writeFile;
  t.mock.method(
    fs,
    "writeFile",
    async (target: Parameters<typeof write>[0]) => {
      await write(target, "x");
      throw new Error("disk full");
    },
  );
  await assert.rejects(
    stageUpload("partial", Buffer.from("bytes"), slot),
    /disk full/,
  );
  await assert.rejects(
    fs.stat(path.join(env.dispatchDir, "chat-uploads", slot.uploadId)),
    { code: "ENOENT" },
  );
});

test("S5 expired bytes are reclaimed and two concurrent writes cannot take the last space", async () => {
  const dir = path.join(env.dispatchDir, "chat-uploads");
  await fs.mkdir(dir, { recursive: true });
  const full = path.join(dir, "e".repeat(32));
  const stale = path.join(dir, "d".repeat(32));
  await fs.writeFile(stale, "old");
  await fs.utimes(stale, 1, 1);
  let occupied = 0;
  for (const entry of await fs.readdir(dir)) {
    const stat = await fs.lstat(path.join(dir, entry));
    if (stat.isFile() && entry !== path.basename(stale)) occupied += stat.size;
  }
  await fs.writeFile(full, "");
  await fs.truncate(full, 500 * 1024 * 1024 - occupied - 1);
  const pending = await reserveUpload();
  assert.equal(pending.limit, 1);
  await assert.rejects(stageUpload("while receiving", Buffer.from("x")), {
    code: "upload-storage-full",
  });
  pending.release();
  const results = await Promise.allSettled([
    stageUpload("a", Buffer.from("a")),
    stageUpload("b", Buffer.from("b")),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(fs.stat(stale), { code: "ENOENT" });
  await assert.rejects(stageUpload("next", Buffer.from("x")), {
    status: 409,
    code: "upload-storage-full",
  });
});
