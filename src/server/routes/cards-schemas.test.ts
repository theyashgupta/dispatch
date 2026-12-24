import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import type { z } from "zod";
import {
  attachmentParamsSchema,
  commentBodySchema,
  createCardBodySchema,
  createGroupBodySchema,
  draftBodySchema,
  groupTitleBodySchema,
  linearStateBodySchema,
  moveBodySchema,
  cardIdParamsSchema,
  openEditorBodySchema,
  sessionBodySchema,
  startBodySchema,
  syncBodySchema,
  unwindBodySchema,
} from "./cards-schemas.js";

/**
 * The object without its undefined fields.
 *
 * @remarks A caught field may be present as undefined.
 */
function defined(value: object): object {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  );
}

function firstCode(schema: z.ZodType, input: unknown): string | undefined {
  const result = schema.safeParse(input);
  return result.success ? undefined : result.error.issues[0]?.message;
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16, 5),
]).toString("base64");
const MARKER = "x DISPATCH_STATUS: DONE";
const MARKER_CODE = "content contains the DISPATCH_STATUS marker";
const MEMBERS = "memberIds must be an array of >=2 distinct card ids";
const COLUMN =
  "invalid column; must be one of: todo, in_progress, needs_input, agent_done, in_review, parked, done, inbox";
const workspace = { folder: "/f", repos: [{ path: "/r", base: "main" }] };

test("commentBodySchema passes a comment through and answers the validator message", () => {
  assert.deepEqual(commentBodySchema.parse({ body: " hi " }), { body: " hi " });
  for (const input of [undefined, [], {}, { body: 5 }, { body: " " }]) {
    assert.equal(firstCode(commentBodySchema, input), "Comment is empty.");
  }
  assert.equal(
    firstCode(commentBodySchema, { body: "a".repeat(20001) }),
    "Comment is longer than 20000 characters.",
  );
  assert.equal(
    firstCode(commentBodySchema, { body: MARKER }),
    "Comment cannot contain DISPATCH_STATUS:.",
  );
});

test("linearStateBodySchema bounds stateId to 1 to 200 UTF-16 units", () => {
  const code = "stateId must be a string of 1 to 200 characters";
  assert.deepEqual(linearStateBodySchema.parse({ stateId: "s".repeat(200) }), {
    stateId: "s".repeat(200),
  });
  for (const input of [undefined, {}, { stateId: 7 }, { stateId: "" }]) {
    assert.equal(firstCode(linearStateBodySchema, input), code);
  }
  assert.equal(
    firstCode(linearStateBodySchema, { stateId: "\u{1F600}".repeat(101) }),
    code,
  );
});

test("moveBodySchema accepts the board columns and the Inbox only", () => {
  assert.deepEqual(moveBodySchema.parse({ column: "inbox" }), {
    column: "inbox",
  });
  assert.deepEqual(moveBodySchema.parse({ column: "done", x: 1 }), {
    column: "done",
  });
  for (const input of [undefined, [], {}, { column: "Done" }, { column: 1 }]) {
    assert.equal(firstCode(moveBodySchema, input), COLUMN);
  }
});

test("startBodySchema reads every field leniently and forms the workspace", () => {
  const empty = { extraDirection: "", newSession: false };
  for (const input of [undefined, [], "x", {}]) {
    assert.deepEqual(defined(startBodySchema.parse(input)), empty);
  }
  assert.deepEqual(
    defined(
      startBodySchema.parse({
        extraDirection: 5,
        playbook: 5,
        newSession: "true",
        inheritFrom: 5,
        folder: "/f",
        repos: [],
      }),
    ),
    { ...empty, workspace: { folder: "/f", repos: [] } },
  );
  assert.deepEqual(
    startBodySchema.parse({
      extraDirection: "go",
      playbook: "p",
      newSession: true,
      inheritFrom: "s1",
      folder: "/f",
      repos: [{ base: "main", path: "/r", extra: 1 }],
    }),
    {
      extraDirection: "go",
      playbook: "p",
      newSession: true,
      inheritFrom: "s1",
      workspace,
    },
  );
  for (const repos of [[null], [["a"]], [{ path: "/r" }], "a"]) {
    assert.equal(
      startBodySchema.parse({ folder: "/f", repos }).workspace,
      undefined,
    );
  }
});

test("sessionBodySchema needs a non-empty sessionId", () => {
  assert.deepEqual(sessionBodySchema.parse({ sessionId: "s" }), {
    sessionId: "s",
  });
  for (const input of [undefined, {}, { sessionId: "" }, { sessionId: 1 }]) {
    assert.equal(firstCode(sessionBodySchema, input), "invalid sessionId");
  }
});

test("openEditorBodySchema accepts code and cursor only", () => {
  assert.deepEqual(openEditorBodySchema.parse({ editor: "cursor" }), {
    editor: "cursor",
  });
  for (const input of [undefined, {}, { editor: "vim" }]) {
    assert.equal(
      firstCode(openEditorBodySchema, input),
      "invalid editor; must be one of: code, cursor",
    );
  }
});

test("createGroupBodySchema checks the title, then the marker, then the member ids", () => {
  assert.deepEqual(
    defined(
      createGroupBodySchema.parse({
        title: " grp ",
        memberIds: ["a", "b"],
        playbook: 5,
        ...workspace,
      }),
    ),
    { title: "grp", memberIds: ["a", "b"], extraDirection: "", workspace },
  );
  for (const input of [
    undefined,
    [],
    {},
    { title: " ", memberIds: [] },
    { title: `${MARKER}${"t".repeat(300)}` },
  ]) {
    assert.equal(firstCode(createGroupBodySchema, input), "invalid-title");
  }
  assert.equal(
    firstCode(createGroupBodySchema, { title: MARKER, memberIds: [] }),
    MARKER_CODE,
  );
  for (const memberIds of [undefined, ["a"], ["a", 1], ["a", "a"]]) {
    assert.equal(
      firstCode(createGroupBodySchema, { title: "t", memberIds }),
      MEMBERS,
    );
  }
  assert.equal(
    createGroupBodySchema.parse({ title: "t", memberIds: ["a", "b"] })
      .workspace,
    undefined,
  );
});

test("unwindBodySchema defaults an absent destination to To Do", () => {
  for (const input of [undefined, [], {}]) {
    assert.deepEqual(unwindBodySchema.parse(input), { to: "todo" });
  }
  assert.deepEqual(unwindBodySchema.parse({ to: "inbox" }), { to: "inbox" });
  for (const to of [null, "", "done", 1]) {
    assert.equal(
      firstCode(unwindBodySchema, { to }),
      "to must be todo or inbox",
    );
  }
});

test("draftBodySchema checks the direction before the images", () => {
  const parsed = draftBodySchema.parse({ direction: " d ", images: [PNG] });
  assert.equal(parsed.direction, "d");
  assert.equal(parsed.images.length, 1);
  assert.deepEqual(draftBodySchema.parse({ direction: "d" }).images, []);
  for (const input of [
    undefined,
    { direction: " " },
    { direction: "d".repeat(10001), images: "x" },
  ]) {
    assert.equal(firstCode(draftBodySchema, input), "invalid-direction");
  }
  for (const images of [null, "x", [5], [""]]) {
    assert.equal(
      firstCode(draftBodySchema, { direction: "d", images }),
      "invalid-images",
    );
  }
});

test("groupTitleBodySchema needs 2 to 50 distinct string ids", () => {
  const ids = Array.from({ length: 50 }, (_, i) => `id-${i}`);
  assert.deepEqual(groupTitleBodySchema.parse({ memberIds: ids }), {
    memberIds: ids,
  });
  for (const memberIds of [
    undefined,
    ["a"],
    ["a", "a"],
    ["a", 1],
    [...ids, "id-50"],
  ]) {
    assert.equal(
      firstCode(groupTitleBodySchema, { memberIds }),
      "invalid-member-ids",
    );
  }
});

test("createCardBodySchema checks title, description, marker, images, then the full length", () => {
  assert.deepEqual(
    createCardBodySchema.parse({ title: " t ", description: " d " }),
    {
      title: "t",
      fullDescription: "d",
      images: [],
    },
  );
  const withImage = createCardBodySchema.parse({
    title: "t",
    description: "d",
    images: [PNG],
  });
  assert.match(
    withImage.fullDescription,
    /^d\n\n## Screenshots\n\n!\[screenshot 1\]/,
  );
  assert.equal(firstCode(createCardBodySchema, undefined), "invalid-title");
  assert.equal(
    firstCode(createCardBodySchema, { title: MARKER, description: 5 }),
    "invalid-description",
  );
  assert.equal(
    firstCode(createCardBodySchema, {
      title: "t",
      description: MARKER,
      images: "x",
    }),
    MARKER_CODE,
  );
  assert.equal(
    firstCode(createCardBodySchema, {
      title: "t",
      description: "d",
      images: {},
    }),
    "invalid-images",
  );
  assert.equal(
    firstCode(createCardBodySchema, {
      title: "t",
      description: "d".repeat(19990),
      images: [PNG],
    }),
    "invalid-description",
  );
});

test("attachmentParamsSchema checks the card id and the file name", () => {
  const name = "0123456789abcdef.png";
  assert.deepEqual(attachmentParamsSchema.parse({ id: "LOCAL-1", name }), {
    id: "LOCAL-1",
    name,
  });
  for (const params of [
    { id: "a.b", name },
    { id: "LOCAL-1", name: "x.png" },
    { id: "LOCAL-1", name: "../0123456789abcdef.png" },
  ]) {
    assert.equal(
      firstCode(attachmentParamsSchema, params),
      "invalid-attachment",
    );
  }
});

test("cardIdParamsSchema accepts a card id and rejects a bad one", () => {
  assert.deepEqual(cardIdParamsSchema.parse({ id: "LOCAL-1" }), {
    id: "LOCAL-1",
  });
  for (const params of [{ id: "a.b" }, { id: "../x" }, { id: 5 }, {}]) {
    assert.equal(firstCode(cardIdParamsSchema, params), "invalid-id");
  }
});

test("syncBodySchema forms the direct target only from a non-empty teamId", () => {
  for (const input of [undefined, [], {}, { teamId: "" }, { teamId: 5 }]) {
    assert.equal(syncBodySchema.parse(input), undefined);
  }
  assert.deepEqual(syncBodySchema.parse({ teamId: "t", stateId: "" }), {
    teamId: "t",
  });
  assert.deepEqual(syncBodySchema.parse({ stateId: "s", teamId: "t" }), {
    teamId: "t",
    stateId: "s",
  });
});

void describe("card session requests", async () => {
  const env = isolateEnv();
  const { store } = await import("../store/board.store.js");
  await store.load();
  const queue = await import("../modules/chat-queue/index.js");
  const input = await import("../services/orchestration/session-input.js");
  const { BOARD_DB_PATH } = await import("../store/board-db.js");

  const db = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
  after(() => {
    db.close();
    env.cleanup();
  });
  function row(id: string) {
    return db.prepare("SELECT * FROM queued_messages WHERE id=?").get(id);
  }

  async function sessionPost(cardId: string) {
    const { sessionInputRouter } = await import("./session-input.route.js");
    const { sessionStreamRouter } = await import("./session-stream.route.js");
    const post = (path: "input" | "stream/interrupt", body: unknown) =>
      new Promise((resolve, reject) => {
        const req = {
          method: "POST",
          url: "/sessions/" + cardId + "/" + path,
          headers: { "sec-fetch-site": "same-origin" },
          body,
        };
        const res = {
          statusCode: 200,
          status(code: number) {
            this.statusCode = code;
            return this;
          },
          json(data: unknown) {
            resolve({ status: this.statusCode, body: data });
          },
        };
        const router =
          path === "input" ? sessionInputRouter : sessionStreamRouter;
        router(req as never, res as never, reject);
      });
    return post;
  }

  void test("card sends and Stops refuse a stale session before changing the queue", async (t) => {
    const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "switch", "");
    const sessionId = await store.mintHookChannel(card.id, randomUUID());
    assert.ok(sessionId);
    await store.setSessionRuntime(card.id, sessionId, "stream");
    const id = randomUUID(),
      held = randomUUID(),
      holdId = randomUUID(),
      other = randomUUID();
    queue.addMessage({
      id: held,
      ownerId: card.id,
      sessionId,
      text: "old",
      files: [],
      state: "waiting",
      system: false,
    });
    queue.holdMessages(card.id, sessionId, randomUUID(), false);
    const before = row(held);
    const getCard = store.getCard.bind(store);
    const switchAtLock = t.mock.method(store, "getCard", (key: string) =>
      key === card.id && input.cardInputBusy()
        ? { ...card, activeSessionId: other }
        : getCard(key),
    );
    const write = t.mock.method(input.sessionTools, "sendStream", () =>
      Promise.resolve("sent"),
    );
    const post = await sessionPost(card.id);
    const refused = { status: 409, body: { error: "session-changed" } };
    assert.deepEqual(
      await post("input", { sessionId: other, id: held, text: "repeat" }),
      refused,
    );
    for (const target of [other, sessionId]) {
      assert.deepEqual(
        await post("input", { sessionId: target, id, text: "new" }),
        refused,
      );
      assert.deepEqual(
        await post("input", { sessionId: target, text: "legacy" }),
        refused,
      );
      const staleStop = async () => {
        assert.deepEqual(
          await post("stream/interrupt", { sessionId: target, holdId }),
          refused,
        );
      };
      if (target === sessionId) await input.withCardBusy(card.id, staleStop);
      else await staleStop();
      assert.deepEqual(
        await post("stream/interrupt", { sessionId: target }),
        refused,
      );
      assert.equal(row(id), undefined);
      assert.equal(row(holdId), undefined);
      assert.deepEqual(row(held), before);
      assert.equal(write.mock.callCount(), 0);
    }
    switchAtLock.mock.restore();
    assert.deepEqual(
      await post("input", { sessionId, id: held, text: "repeat" }),
      { status: 200, body: { result: "held" } },
    );
    assert.deepEqual(await post("stream/interrupt", { sessionId, holdId }), {
      status: 200,
      body: { stopped: false, restoreText: null },
    });
    assert.equal(row(held)?.hold_id, holdId);
    assert.equal(row(holdId)?.system, 1);
  });

  void test("a busy card accepts Stop with holdId and a repeat returns the receipt", async () => {
    const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "busy", "");
    const sessionId = await store.mintHookChannel(card.id, randomUUID());
    assert.ok(sessionId);
    await store.setSessionRuntime(card.id, sessionId, "stream");
    const holdId = randomUUID();
    const add = () => {
      const id = randomUUID();
      queue.addMessage({
        id,
        ownerId: card.id,
        sessionId,
        text: "queued",
        files: [],
        state: "waiting",
        system: false,
        clearHeld: false,
      });
      return id;
    };
    const first = add();
    const post = await sessionPost(card.id);
    const stop = () => post("stream/interrupt", { sessionId, holdId });
    await input.withCardBusy(card.id, async () => {
      const result = await stop();
      assert.deepEqual(result, {
        status: 200,
        body: { stopped: false, restoreText: null },
      });
      assert.equal(row(first)?.state, "held");
      assert.equal(row(first)?.hold_id, holdId);
      assert.equal(row(holdId)?.reason, "false");
      const later = add();
      assert.deepEqual(await stop(), result);
      assert.equal(row(later)?.state, "waiting");
    });
  });
});
