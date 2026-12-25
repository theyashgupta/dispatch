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

test("a picture shows the name of the send that the transcript line belongs to", async () => {
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { openBoardDb } = await import("../../store/board-db.js");
  const { queue } = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => queue }));
  const { records, attachments } = queue;
  assert.ok(records && attachments);
  for (const [outcome, retry, expected] of [
    ["delivered", false, ["a.png", "b.png"]],
    ["failed", false, ["b.png"]],
    ["failed", true, ["b.png", "a.png"]],
    ["removed", false, ["b.png"]],
    ["unknown", false, ["a.png", "b.png"]],
    ["unknown", true, ["b.png", "a.png"]],
  ] as const) {
    const sessionId = outcome + (retry ? "-retry" : "");
    const files = ["a.png", "b.png"].map((name) => ({
      id: sessionId + name,
      name,
      kind: "image" as const,
      mime: "image/png",
      size: 8,
      path: "/work/.dispatch-uploads/" + name,
      sha256: "same",
    }));
    attachments.save(sessionId, sessionId, files);
    for (const file of files)
      queue.addMessage({
        id: file.id,
        sessionId,
        ownerId: sessionId,
        files: [file],
        text: "",
        system: false,
        state: "waiting",
      });
    const [a, b] = files;
    queue.finishTurn(sessionId, a.id);
    const row = records.find(a.id);
    assert.ok(row);
    records.save({
      ...row,
      state: outcome === "unknown" ? "failed" : outcome,
      reason: outcome === "unknown" ? "unknown" : null,
    });
    queue.finishTurn(sessionId, b.id);
    if (retry) {
      records.save({ ...row, state: "waiting" });
      queue.finishTurn(sessionId, a.id);
    }
    queue.finishTurn(sessionId);
    const result = matchAttachments(
      sessionId,
      "",
      expected.map(() => "same"),
    );
    assert.deepEqual(
      result?.attachments.map((file) => file.name),
      expected,
      sessionId,
    );
  }
});
