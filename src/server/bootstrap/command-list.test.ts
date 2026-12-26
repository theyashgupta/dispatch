import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import type { Router } from "express";
import type { ChatCommandList } from "../../shared/chat-commands.js";
import type { Card } from "../../shared/types.js";
import type { PrReviewSession } from "../../shared/pr-review.js";
import { isolateEnv } from "../test-support/fixtures.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";
import type { ChatRow } from "../store/board-db.js";

const env = isolateEnv();
after(() => env.cleanup());
const { setBoardRepository } = await import("../store/board-repository.js");
const { writeReviewSession } = await import("../store/review.store.js");
const { chatsRouter } = await import("../modules/chats/index.js");
const { sessionInputRouter } = await import("../routes/session-input.route.js");
const { prReviewsRouter } = await import("../routes/pr-reviews.route.js");
const reviewService =
  await import("../services/orchestration/pr-review-session.js");
const cards = new Map<string, Card>();
const chats = new Map<string, ChatRow>();
setBoardRepository(
  fakeBoardRepository({
    getCard: (id) => cards.get(id),
    getChat: (id) => chats.get(id),
  }),
);

function commands(router: Router, url: string) {
  return new Promise<ChatCommandList>((resolve, reject) => {
    const res = {
      status(code: number) {
        assert.equal(code, 200);
        return this;
      },
      json: resolve,
    };
    void router(
      { url, method: "GET", headers: {} } as never,
      res as never,
      reject,
    );
  });
}
const cases = [
  ["claude", true],
  ["codex", false],
  [undefined, true],
] as const;

test("card commands use the active provider or the default without a session", async () => {
  for (const [provider, expected] of cases) {
    const id = randomUUID();
    const session = provider ? { id: "active", provider } : undefined;
    cards.set(id, {
      id,
      activeSessionId: session?.id,
      sessions: session ? [session] : [],
    } as Card);
    const result = await commands(
      sessionInputRouter,
      `/sessions/${id}/commands`,
    );
    assert.equal(result.capabilities.readsFileMentions, expected);
  }
});
test("chat commands report file mentions for the stored provider", async () => {
  for (const [provider, expected] of cases) {
    const id = randomUUID();
    chats.set(id, { id, folder: env.root, provider } as ChatRow);
    const result = await commands(chatsRouter, `/chats/${id}/commands`);
    assert.equal(result.capabilities.readsFileMentions, expected);
  }
});
test("review commands report file mentions for the stored provider", async () => {
  const id = "sample__project__12";
  for (const [provider, expected] of cases) {
    await writeReviewSession({
      id,
      provider,
      runtime: "stream",
    } as PrReviewSession);
    const result = await commands(
      prReviewsRouter,
      `/pr-reviews/${id}/commands`,
    );
    assert.equal(result.capabilities.readsFileMentions, expected);
  }
});
test("review command lookup exposes only the route entry point", () => {
  assert.equal(typeof reviewService.reviewCommandList, "function");
  assert.equal("reviewCommands" in reviewService, false);
});
