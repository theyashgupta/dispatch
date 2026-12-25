import test from "node:test";
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
const env = isolateEnv();
test.after(() => env.cleanup());
const { readPicture, matchAttachments } =
  await import("./chat-attachments.service.js");

test("only unchanged regular raster uploads under the real uploads folder are readable", async (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "pictures-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ".dispatch-uploads");
  fs.mkdirSync(dir);
  const target = path.join(dir, "one");
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = {
    id: "one",
    name: "one",
    kind: "image" as const,
    mime: "image/png",
    size: bytes.length,
    path: target,
    sha256: hash("sha256", bytes),
  };
  fs.writeFileSync(target, bytes);
  assert.deepEqual(await readPicture(file), bytes);
  assert.equal(await readPicture({ ...file, mime: "image/svg+xml" }), null);
  const svg = Buffer.from("<svg/>");
  fs.writeFileSync(target, svg);
  assert.equal(
    await readPicture({
      ...file,
      size: svg.length,
      sha256: hash("sha256", svg),
    }),
    null,
  );
  fs.writeFileSync(target, Buffer.alloc(bytes.length));
  assert.equal(await readPicture(file), null);
  fs.unlinkSync(target);
  assert.equal(await readPicture(file), null);
  fs.mkdirSync(target);
  assert.equal(await readPicture(file), null);
  fs.rmdirSync(target);
  const outside = path.join(root, "one");
  fs.writeFileSync(outside, bytes);
  assert.equal(await readPicture({ ...file, path: outside }), null);
  assert.equal(await readPicture({ ...file, path: dir + "/../one" }), null);
  fs.symlinkSync(outside, target);
  assert.equal(await readPicture(file), null);
  fs.unlinkSync(target);
  fs.rmdirSync(dir);
  fs.symlinkSync(root, dir);
  assert.equal(await readPicture(file), null);
});

test("inline matches advance within a single message and across previous occurrences", async () => {
  const { setBoardRepository } =
    await import("../../store/board-repository.js");

  const files = ["one", "two", "three"].map((id) => ({
    id,
    name: id + ".gif",
    kind: "image" as const,
    mime: "image/gif",
    size: 6,
    path: "/work/.dispatch-uploads/" + id,
    sha256: "same",
  }));
  const { openBoardDb } = await import("../../store/board-db.js");
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  db.queue.attachments?.save("repeat", "one", files);
  const matched = matchAttachments(
    "repeat",
    "",
    ["same", "same"],
    new Map([["same", 1]]),
  );
  assert.deepEqual(
    matched?.attachments.map((item) => item.name),
    ["two.gif", "three.gif"],
  );
});
