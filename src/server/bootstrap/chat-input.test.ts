import fs from "node:fs";
import path from "node:path";
import { hash } from "node:crypto";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";
import test from "node:test";
import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import express from "express";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { mountApi } = await import("./index.js");

test("review input accepts a one MiB picture encoded as JSON", async () => {
  const app = express();
  const router = express.Router();
  router.post("/pr-reviews/one/input", (_req, res) => {
    res.status(204).end();
  });
  mountApi(app, router);
  const bytes = Buffer.alloc(1024 * 1024);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const body = Buffer.from(
    JSON.stringify({
      text: "",
      attachments: [{ name: "one.png", data: bytes.toString("base64") }],
    }),
  );
  const req = new IncomingMessage(new Socket());
  req.method = "POST";
  req.url = "/api/pr-reviews/one/input";
  req.headers = {
    "content-type": "application/json",
    "content-length": String(body.length),
  };
  req.push(body);
  req.push(null);
  req.complete = true;
  const res = new ServerResponse(req);
  const status = await new Promise<number>((resolve) => {
    res.end = () => {
      resolve(res.statusCode);
      return res;
    };
    app(req, res);
  });
  assert.equal(status, 204);
});

test("the remote gate rejects a foreign Origin on attachment reads", async () => {
  const app = express();
  mountApi(app, express.Router());
  app.use((await import("../shared/http/index.js")).httpErrorHandler);
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.headers = { origin: "https://192.0.2.1" };
  req.url = "/api/chat-attachments/a/b";
  const res = new ServerResponse(req);
  const status = await new Promise<number>((resolve) => {
    res.end = () => {
      resolve(res.statusCode);
      return res;
    };
    app(req, res);
  });
  assert.equal(status, 401);
});

const { setBoardRepository } = await import("../store/board-repository.js");
const { openBoardDb } = await import("../store/board-db.js");
const { ownedTranscriptPage, setTranscriptOwner, transcriptLimits } =
  await import("../services/orchestration/session-transcript.js");
test("older pages match repeated files and image bytes by sending session, never by arbitrary text", async () => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  const file = path.join(env.root, "history.jsonl");
  const note = {
    id: "note",
    name: "one.txt",
    kind: "text" as const,
    mime: "text/plain",
    size: 3,
  };
  const image = {
    id: "img",
    name: "pic.png",
    kind: "image" as const,
    mime: "image/png",
    size: 3,
  };
  const target = "/work/.dispatch-uploads/one.txt";
  db.queue.attachments?.save("chat:one", "one", [
    { ...note, path: target, sha256: "digest" },
    {
      ...image,
      path: "/work/.dispatch-uploads/pic.png",
      sha256: hash("sha256", "abc"),
    },
  ]);
  setTranscriptOwner("chat", () => ({
    provider: "claude",
    live: false,
    locate: () =>
      Promise.resolve({ path: file, cwd: env.root, sessionId: "agent" }),
  }));
  const suffix = "Attached files: " + target;
  const content = [
    { type: "text", text: "keep\n\n" + suffix },
    { type: "image", source: { type: "base64", data: "YWJj" } },
  ];
  const messages = [
    content,
    suffix,
    "keep " + suffix,
    "mention " + target,
    ...Array.from({ length: transcriptLimits.windowEvents + 1 }, (_, i) =>
      String(i),
    ),
  ];
  fs.writeFileSync(
    file,
    messages
      .map(
        (body, i) =>
          JSON.stringify({
            type: "user",
            uuid: String(i),
            message: { role: "user", content: body },
          }) + "\n",
      )
      .join(""),
  );
  await ownedTranscriptPage("chat:one", { limit: 2 });
  const page = await ownedTranscriptPage("chat:one", { before: 4, limit: 4 });
  assert.deepEqual(
    page.events.map((e) =>
      e.type === "user" ? [e.text, e.attachments] : null,
    ),
    [
      ["keep", [note, image]],
      ["", [note]],
      ["keep", [note]],
      ["mention " + target, undefined],
    ],
  );
});

test("an attachment-only send without a client id saves the inline image and passes public references", async (t) => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  const { sessionTools, streamSendInput } =
    await import("../services/orchestration/session-input.js");
  const target = {
    root: env.root,
    sessionId: "review:one",
    ownerId: "one",
    provider: "claude",
  };
  const picture = {
    name: "one.gif",
    data: Buffer.from("GIF89a").toString("base64"),
  };
  const stub: typeof sessionTools.sendStream = () => Promise.resolve("sent");
  const send = t.mock.method(sessionTools, "sendStream", stub);
  assert.equal(
    await streamSendInput(target, "", [picture], () => {}),
    "confirmed",
  );
  const [file] = db.queue.attachments?.list(target.sessionId) ?? [];
  assert.equal(fs.readFileSync(file.path).toString("base64"), picture.data);
  assert.deepEqual(send.mock.calls[0].arguments[5], [
    { id: file.id, name: "one.gif", mime: "image/gif", size: 6, kind: "image" },
  ]);
});

test("replayed identical images keep their send names across an older-page checkpoint", async () => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  const key = "chat:repeat";
  const file = path.join(env.root, "repeat.jsonl");
  const data = Buffer.from("GIF89a").toString("base64");
  const picture = { kind: "image" as const, mime: "image/gif", size: 6 };
  const a = { ...picture, id: "a", name: "a.gif" };
  const b = { ...picture, id: "b", name: "b.gif" };
  db.queue.attachments?.save(
    key,
    "repeat",
    [a, b].map((ref) => ({
      ...ref,
      path: "/work/.dispatch-uploads/" + ref.name,
      sha256: hash("sha256", "GIF89a"),
    })),
  );
  const lines: string[] = [];
  function append(content: unknown) {
    lines.push(
      JSON.stringify({
        type: "user",
        uuid: String(lines.length),
        message: { role: "user", content },
      }),
    );
  }
  for (const ref of [a, a, b]) {
    const id = "repeat-" + lines.length;
    db.queue.addMessage({
      id,
      sessionId: key,
      ownerId: "repeat",
      text: "",
      files: [ref],
      state: "sending",
      system: false,
    });
    db.queue.finishTurn(key);
    append([{ type: "image", source: { type: "base64", data } }]);
    if (lines.length === 2)
      while (lines.length < transcriptLimits.markEvery) append("between");
  }
  const before = lines.length;
  setTranscriptOwner("chat", () => ({
    provider: "claude",
    live: false,
    locate: () =>
      Promise.resolve({ path: file, cwd: env.root, sessionId: "agent" }),
  }));
  const save = () => fs.writeFileSync(file, lines.join("\n") + "\n");
  save();
  const live = await ownedTranscriptPage(key, { limit: before });
  assert.deepEqual(
    live.events.flatMap((event) =>
      event.type === "user" ? (event.attachments ?? []) : [],
    ),
    [a, a, b],
  );
  for (let i = 0; i <= transcriptLimits.windowEvents; i++) append("later");
  save();
  const page = await ownedTranscriptPage(key, { before, limit: 1 });
  const [event] = page.events;
  assert.deepEqual(event.type === "user" && event.attachments, [b]);
});
