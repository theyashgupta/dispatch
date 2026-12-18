import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { installFakeTmux } from "../test-support/fake-tmux.js";
import { isolateEnv } from "../test-support/fixtures.js";
import type { Card } from "../../shared/types.js";

const env = isolateEnv();
installFakeTmux(env);
const express = (await import("express")).default;
const { setBoardRepository } = await import("../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../test-support/fake-board-repository.js");
const { sessionInputRouter } = await import("./session-input.route.js");
const { sessionTools } =
  await import("../services/orchestration/session-input.js");

const root = fs.realpathSync(env.root);
const cards = new Map<string, Card>();
setBoardRepository(fakeBoardRepository({ getCard: (id) => cards.get(id) }));
const typed: string[] = [];
sessionTools.send = (_card, _session, text) => {
  typed.push(text);
  return Promise.resolve("confirmed");
};
const written: unknown[] = [];
sessionTools.sendStream = (_cardId, _sessionId, content) => {
  written.push(content);
  return Promise.resolve("sent");
};
sessionTools.streamStatus = () =>
  ({ requests: [] }) as unknown as ReturnType<typeof sessionTools.streamStatus>;

const app = express();
app.use("/api", express.json({ limit: "20mb" }), sessionInputRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

/** POST an input body and parse the reply. */
async function post(cardId: string, body: unknown) {
  const res = await fetch(`${base}/sessions/${cardId}/input`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const TEXT = Buffer.from("hello").toString("base64");
cards.set("C-term", {
  id: "C-term",
  activeSessionId: "s1",
  sessions: [{ id: "s1", tmuxSession: "dsp-C", workspacePath: root }],
} as unknown as Card);
cards.set("C-stream", {
  id: "C-stream",
  activeSessionId: "s1",
  sessions: [{ id: "s1", runtime: "stream", workspacePath: root }],
} as unknown as Card);

void test("a terminal input with only attachments types the saved paths", async () => {
  typed.length = 0;
  const reply = await post("C-term", {
    text: "",
    attachments: [{ name: "notes.txt", data: TEXT }],
  });
  assert.deepEqual([reply.status, reply.body], [200, { result: "confirmed" }]);
  assert.match(
    typed[0] ?? "",
    new RegExp(
      `^Attached files: ${path.join(root, ".dispatch-uploads")}/[0-9a-f]{12}-notes\\.txt$`,
    ),
  );
});

void test("a stream input sends an image as a content block", async () => {
  written.length = 0;
  const reply = await post("C-stream", {
    text: "what is this",
    attachments: [{ name: "shot.png", data: PNG.toString("base64") }],
  });
  assert.deepEqual([reply.status, reply.body], [200, { result: "confirmed" }]);
  assert.deepEqual(written[0], [
    { type: "text", text: "what is this" },
    {
      type: "image",
      source: {
        type: "base64",
        media_type: "image/png",
        data: PNG.toString("base64"),
      },
    },
  ]);
});

void test("bad attachment bodies are 400 invalid-attachment, with the rule and reason when a rule broke", async () => {
  typed.length = 0;
  const many = await post("C-term", {
    text: "x",
    attachments: Array.from({ length: 6 }, () => ({
      name: "a.txt",
      data: TEXT,
    })),
  });
  assert.equal(many.status, 400);
  assert.equal(many.body.error, "invalid-attachment");
  assert.equal(many.body.rule, undefined, "the schema refuses the count");
  const binary = await post("C-term", {
    text: "x",
    attachments: [
      { name: "x.txt", data: Buffer.from([0, 1]).toString("base64") },
    ],
  });
  assert.deepEqual(
    [binary.status, binary.body.error, binary.body.rule, binary.body.file],
    [400, "invalid-attachment", "type", "x.txt"],
  );
  for (const attachments of [
    "x",
    [{ name: "a.txt" }],
    [{ name: "", data: TEXT }],
    [{ name: "a.txt", data: TEXT, mime: "text/plain" }],
  ]) {
    const reply = await post("C-term", { text: "x", attachments });
    assert.deepEqual(
      [reply.status, reply.body.error],
      [400, "invalid-attachment"],
      JSON.stringify(attachments),
    );
  }
  for (const body of [{ text: "" }, { text: "", attachments: [] }]) {
    const reply = await post("C-term", body);
    assert.deepEqual([reply.status, reply.body.error], [400, "invalid-text"]);
  }
  assert.deepEqual(typed, []);
});
