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
const { restoreUploads, readPicture, matchAttachments } =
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

test("pictures with the same digest use the newest name in their session", async () => {
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { openBoardDb } = await import("../../store/board-db.js");
  const { queue } = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => queue }));
  const picture = (name: string, sha256 = "same") => ({
    id: name,
    name,
    sha256,
    kind: "image" as const,
    mime: "image/png",
    size: 8,
    path: "/work/.dispatch-uploads/" + name,
  });
  const dir = path.join(fs.realpathSync(env.root), ".dispatch-uploads");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "note.txt");
  const bytes = Buffer.from("notes");
  fs.writeFileSync(file, bytes);
  queue.attachments?.save("draft", "owner", [
    {
      id: "note",
      path: file,
      name: "note.txt",
      size: bytes.length,
      sha256: hash("sha256", bytes),
      mime: "text/plain",
      kind: "text",
    },
  ]);
  assert.equal(
    (await restoreUploads("draft", ["note"]))[0].data,
    bytes.toString("base64"),
  );
  fs.writeFileSync(file, "other");
  assert.deepEqual(await restoreUploads("draft", ["note"]), []);
  const first = picture("z.png");
  queue.attachments?.save("one", "owner", [
    first,
    picture("a.png"),
    picture("b.png", "other"),
  ]);
  queue.attachments?.save("two", "owner", [picture("foreign.png")]);
  for (const [session, text, digests, expected] of [
    ["one", "", ["same", "same"], ["a.png", "a.png"]],
    ["one", "", ["other", "same"], ["b.png", "a.png"]],
    ["one", "Attached files: " + first.path, [], ["a.png"]],
    ["two", "", ["same"], ["foreign.png"]],
  ] as const) {
    const matched = matchAttachments(session, text, digests);
    assert.deepEqual(
      matched?.attachments.map((file) => file.name),
      expected,
    );
  }
});
