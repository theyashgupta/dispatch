import assert from "node:assert/strict";
import test from "node:test";
import type { Card, Session } from "../../../shared/types.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const tmux = installFakeTmux(env);
const { setBoardRepository } = await import("../../store/board-repository.js");
const { homeIdentity, cacheHomeIdentity } =
  await import("../../modules/accounts/index.js");
const { hasLiveClaudeSession } = await import("./claude-account-ops.js");
const session = { tmuxSession: "work", claudeAccountId: "work" } as Session & {
  tmuxSession: string;
};
setBoardRepository(
  fakeBoardRepository({
    sessionsWithTmux: () => [{ session, card: {} as Card }],
  }),
);
test.after(() => env.cleanup());

void test("only a live terminal job owns the login of its account", async () => {
  assert.equal(await hasLiveClaudeSession("work"), true);
  assert.equal(await hasLiveClaudeSession("default"), false);
  session.terminalMove = { accountId: "pending", phase: "waiting" };
  assert.equal(await hasLiveClaudeSession("pending"), true);
  tmux.reset({ "at-prompt": "" });
  assert.equal(await hasLiveClaudeSession("work"), false);
  assert.equal(await hasLiveClaudeSession("pending"), true);
  session.terminalMove.phase = "available";
  assert.equal(await hasLiveClaudeSession("pending"), false);
  tmux.reset({ "dead.work": "" });
  assert.equal(await hasLiveClaudeSession("work"), false);
});

void test("home reads return the last known identity during one background refresh", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - 301000 });
  const known = {
    loggedIn: true,
    email: "old@example.com",
    orgId: "org",
    orgName: "",
    subscriptionType: "",
  };
  cacheHomeIdentity(known);
  cacheHomeIdentity({ ...known, loggedIn: null, email: "" });
  t.mock.timers.reset();
  const { getProvider, DEFAULT_PROVIDER_ID } =
    await import("../../modules/providers/index.js");
  const status = t.mock.method(getProvider(DEFAULT_PROVIDER_ID), "account");
  assert.deepEqual(await Promise.all([homeIdentity(), homeIdentity()]), [
    known,
    known,
  ]);
  await waitFor(
    async () => (await homeIdentity()).email === "home@example.com",
    5000,
    "home refresh",
  );
  assert.equal(status.mock.callCount(), 1);
});
