import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { store } = await import("../../store/board.store.js");
await store.load();
const records = store.messageQueue().records;
assert.ok(records);
const row = (id: string) => records.find(id);
const { autoUpdateTick, updateTools } = await import("./updates.service.js");
const { streamSendInput } =
  await import("../../services/orchestration/session-input.js");

void test("automatic update refuses storage before launch", async (t) => {
  const id = randomUUID();
  const add = () =>
    streamSendInput(
      {
        provider: "claude",
        root: env.root,
        ownerId: "owner",
        sessionId: "review:update",
      },
      id,
      [],
      () => {},
      { id },
    );
  let refusal: Promise<unknown> | undefined;
  const original = { ...updateTools };
  t.after(() => {
    Object.assign(updateTools, original);
  });
  Object.assign(updateTools, {
    settings: () => ({
      updateMode: "idle",
      installMode: "global",
      hasService: true,
    }),
    active: () => false,
    sessions: () => Promise.resolve([]),
    reviews: () => Promise.resolve([]),
    status: () =>
      Promise.resolve({
        current: "1.0.0",
        latest: "2.0.0",
        updateAvailable: true,
        installMode: "global",
      }),
    install: () => {
      refusal = assert.rejects(add(), { code: "update-installing" });
      return Promise.resolve({ ok: false, command: "update" });
    },
  } satisfies Partial<typeof updateTools>);
  await autoUpdateTick();
  assert.ok(refusal);
  await refusal;
  assert.equal(row(id), undefined);
});
