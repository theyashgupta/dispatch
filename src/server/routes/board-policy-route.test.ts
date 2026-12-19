import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import { parseBoardKey } from "../../shared/board-key.js";
import type { Board, BoardKey, BoardPolicy } from "../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { boardPolicyRouter } = await import("./board-policy.route.js");
const { httpErrorHandler } = await import("../shared/http/index.js");

const PLC = parseBoardKey("PLC") as BoardKey;
await store.load();
await store.createBoard({
  key: PLC,
  name: "Policy",
  workspaceRoot: "/plc/sessions",
  repositories: [],
  linearTeamKeys: [],
});

const app = express();
app.use("/api", express.json(), boardPolicyRouter, httpErrorHandler);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

interface Reply {
  status: number;
  text: string;
  body: { board: Board; error?: string };
}

async function put(route: string, body: unknown): Promise<Reply> {
  const res = await fetch(`${base}${route}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Reply["body"] };
}

const VALID: BoardPolicy = {
  concurrencyCap: 5,
  loopModel: "claude-sonnet-5-5:high",
  handoffPercent: 40,
  handoffHardPercent: 70,
  usageLimit: "stop",
  budgetPerGroup: 25.5,
  budgetWarnPercent: 80,
  supervisor: "off",
  groupPlaybook: null,
  crossSessionInbound: null,
  memoryFloorMb: 1024,
  swapCeilingMb: 8192,
  sessionRuntime: "stream",
  repoHooks: false,
  defaultAccountId: null,
};

function stored(): BoardPolicy | undefined {
  return store.getBoard(PLC)?.policy;
}

async function expectRefusal(
  body: unknown,
  status: number,
  error: string,
): Promise<void> {
  const before = JSON.stringify(stored());
  const got = await put("/boards/PLC/policy", body);
  assert.equal(got.status, status, got.text);
  assert.equal(got.body.error, error);
  assert.equal(
    JSON.stringify(stored()),
    before,
    "a refused body writes nothing",
  );
}

test("a valid full policy answers 200, the board carries it and the store holds it", async () => {
  const before = stored();
  assert.notDeepEqual(before, VALID);
  const got = await put("/boards/PLC/policy", VALID);
  assert.equal(got.status, 200, got.text);
  assert.equal(got.body.board.key, "PLC");
  assert.deepEqual(got.body.board.policy, VALID);
  assert.deepEqual(stored(), VALID);
});

test("a body that is not an object answers 400 invalid-policy and writes nothing", async () => {
  await expectRefusal([], 400, "invalid-policy");
});

test("an unknown field answers 400 and writes nothing", async () => {
  await expectRefusal({ ...VALID, extra: 1 }, 400, "unknown-field");
});

test("usageLimit credits answers 400 and writes nothing", async () => {
  await expectRefusal(
    { ...VALID, usageLimit: "credits" },
    400,
    "invalid-usageLimit",
  );
});

test("a negative concurrencyCap answers 400 and writes nothing", async () => {
  await expectRefusal(
    { ...VALID, concurrencyCap: -1 },
    400,
    "invalid-concurrencyCap",
  );
});

test("loops, handoff and hard handoff keep the ranges of the policy form", async () => {
  const ok: Partial<BoardPolicy>[] = [
    { concurrencyCap: 1 },
    { concurrencyCap: 10 },
    { handoffPercent: 10, handoffHardPercent: 11 },
    { handoffPercent: 95, handoffHardPercent: 100 },
  ];
  for (const patch of ok) {
    const got = await put("/boards/PLC/policy", { ...VALID, ...patch });
    assert.equal(got.status, 200, JSON.stringify(patch));
  }
  const refused: [Partial<BoardPolicy>, string][] = [
    [{ concurrencyCap: 11 }, "invalid-concurrencyCap"],
    [{ handoffPercent: 9 }, "invalid-handoffPercent"],
    [{ handoffPercent: 96, handoffHardPercent: 100 }, "invalid-handoffPercent"],
    [{ handoffPercent: 50, handoffHardPercent: 50 }, "hard-below-handoff"],
    [{ handoffHardPercent: 101 }, "invalid-handoffHardPercent"],
    [{ budgetPerGroup: 100_001 }, "invalid-budgetPerGroup"],
  ];
  for (const [patch, error] of refused) {
    await expectRefusal({ ...VALID, ...patch }, 400, error);
  }
});

test("handoffPercent 101 answers 400 and writes nothing", async () => {
  await expectRefusal(
    { ...VALID, handoffPercent: 101 },
    400,
    "invalid-handoffPercent",
  );
});

test("handoffHardPercent below handoffPercent answers 400 and writes nothing", async () => {
  await expectRefusal(
    { ...VALID, handoffPercent: 60, handoffHardPercent: 59 },
    400,
    "hard-below-handoff",
  );
});

test("an unknown board key answers 404", async () => {
  const got = await put("/boards/NOPE/policy", VALID);
  assert.equal(got.status, 404, got.text);
  assert.equal(got.body.error, "unknown-board");
});

test("a retired orchestrator field answers 400 unknown-field and writes nothing", async () => {
  for (const retired of [
    { orchestratorModel: "opus" },
    { wakeMinutes: 15 },
    { roadmapApproval: "rules" },
    { shipRights: "open_prs" },
  ]) {
    await expectRefusal({ ...VALID, ...retired }, 400, "unknown-field");
  }
});

test("an unknown loopModel answers 400 and writes nothing", async () => {
  for (const loopModel of [
    "sonnet",
    "claude-opus-5-5",
    "claude-opus-5-5:low",
  ]) {
    await expectRefusal({ ...VALID, loopModel }, 400, "invalid-loopModel");
  }
});

test("the listed loop models are accepted, with a null loop model", async () => {
  for (const body of [
    { ...VALID, loopModel: null },
    { ...VALID, loopModel: "claude-sonnet-5-5:high" },
    { ...VALID, loopModel: "claude-opus-5-5:max" },
  ]) {
    const got = await put("/boards/PLC/policy", body);
    assert.equal(got.status, 200, got.text);
    assert.deepEqual(stored(), body);
  }
});

test("groupPlaybook accepts null and a playbook name and reads both back", async () => {
  for (const groupPlaybook of ["Write code directly", null]) {
    const got = await put("/boards/PLC/policy", { ...VALID, groupPlaybook });
    assert.equal(got.status, 200, got.text);
    assert.equal(got.body.board.policy.groupPlaybook, groupPlaybook);
    assert.equal(stored()?.groupPlaybook, groupPlaybook);
  }
});

test("an omitted groupPlaybook keeps the stored name and an explicit null clears it", async () => {
  await put("/boards/PLC/policy", { ...VALID, groupPlaybook: "Keep me" });
  const kept = await put("/boards/PLC/policy", {
    ...VALID,
    groupPlaybook: undefined,
  });
  assert.equal(kept.status, 200, kept.text);
  assert.equal(kept.body.board.policy.groupPlaybook, "Keep me");
  assert.equal(stored()?.groupPlaybook, "Keep me");
  const cleared = await put("/boards/PLC/policy", {
    ...VALID,
    groupPlaybook: null,
  });
  assert.equal(cleared.status, 200, cleared.text);
  assert.equal(cleared.body.board.policy.groupPlaybook, null);
  assert.equal(stored()?.groupPlaybook, null);
});

test("an empty, over 200 unit or non-string groupPlaybook answers 400 and writes nothing", async () => {
  for (const groupPlaybook of [
    "",
    "x".repeat(201),
    "\u{1F600}".repeat(101),
    5,
  ]) {
    await expectRefusal(
      { ...VALID, groupPlaybook },
      400,
      "invalid-groupPlaybook",
    );
  }
});

test("crossSessionInbound accepts each value and null and reads each back", async () => {
  for (const crossSessionInbound of ["accept", "hold", "refuse", null]) {
    const got = await put("/boards/PLC/policy", {
      ...VALID,
      crossSessionInbound,
    });
    assert.equal(got.status, 200, got.text);
    assert.equal(
      got.body.board.policy.crossSessionInbound,
      crossSessionInbound,
    );
    assert.equal(stored()?.crossSessionInbound, crossSessionInbound);
  }
});

test("an omitted crossSessionInbound keeps the stored value", async () => {
  await put("/boards/PLC/policy", { ...VALID, crossSessionInbound: "accept" });
  const kept = await put("/boards/PLC/policy", {
    ...VALID,
    crossSessionInbound: undefined,
  });
  assert.equal(kept.status, 200, kept.text);
  assert.equal(kept.body.board.policy.crossSessionInbound, "accept");
  assert.equal(stored()?.crossSessionInbound, "accept");
});

test("an unknown crossSessionInbound answers 400 and the stored value does not change", async () => {
  await put("/boards/PLC/policy", { ...VALID, crossSessionInbound: "hold" });
  for (const crossSessionInbound of ["bogus", "", 5]) {
    await expectRefusal(
      { ...VALID, crossSessionInbound },
      400,
      "invalid-crossSessionInbound",
    );
  }
  assert.equal(stored()?.crossSessionInbound, "hold");
});

test("a fresh board has the memory floor 1024 MB and the swap ceiling 8192 MB", async () => {
  const fresh = parseBoardKey("MEMF") as BoardKey;
  await store.createBoard({
    key: fresh,
    name: "Memory",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.equal(store.getBoard(fresh)?.policy.memoryFloorMb, 1024);
  assert.equal(store.getBoard(fresh)?.policy.swapCeilingMb, 8192);
});

test("memoryFloorMb and swapCeilingMb accept their range ends and read back", async () => {
  for (const [memoryFloorMb, swapCeilingMb] of [
    [0, 256],
    [65536, 65536],
    [2048, 3072],
  ]) {
    const got = await put("/boards/PLC/policy", {
      ...VALID,
      memoryFloorMb,
      swapCeilingMb,
    });
    assert.equal(got.status, 200, got.text);
    assert.equal(got.body.board.policy.memoryFloorMb, memoryFloorMb);
    assert.equal(stored()?.swapCeilingMb, swapCeilingMb);
  }
});

test("an omitted memoryFloorMb and swapCeilingMb keep the stored values", async () => {
  await put("/boards/PLC/policy", {
    ...VALID,
    memoryFloorMb: 1500,
    swapCeilingMb: 5000,
  });
  const kept = await put("/boards/PLC/policy", {
    ...VALID,
    memoryFloorMb: undefined,
    swapCeilingMb: undefined,
  });
  assert.equal(kept.status, 200, kept.text);
  assert.equal(stored()?.memoryFloorMb, 1500);
  assert.equal(stored()?.swapCeilingMb, 5000);
});

test("an out-of-range memory floor or swap ceiling answers 400 and the policy does not change", async () => {
  for (const memoryFloorMb of [-1, 65537, 1.5, "1024"]) {
    await expectRefusal(
      { ...VALID, memoryFloorMb },
      400,
      "invalid-memoryFloorMb",
    );
  }
  for (const swapCeilingMb of [255, 65537, 1.5, "4096"]) {
    await expectRefusal(
      { ...VALID, swapCeilingMb },
      400,
      "invalid-swapCeilingMb",
    );
  }
});

test("a fresh board has the budget warning 80 percent", async () => {
  const fresh = parseBoardKey("BWRN") as BoardKey;
  await store.createBoard({
    key: fresh,
    name: "Budget warning",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.equal(store.getBoard(fresh)?.policy.budgetWarnPercent, 80);
});

test("a budgetWarnPercent of 70 answers 200 and the board reads 70", async () => {
  const got = await put("/boards/PLC/policy", {
    ...VALID,
    budgetWarnPercent: 70,
  });
  assert.equal(got.status, 200, got.text);
  assert.equal(got.body.board.policy.budgetWarnPercent, 70);
  assert.equal(stored()?.budgetWarnPercent, 70);
});

test("an omitted budgetWarnPercent keeps the stored value", async () => {
  await put("/boards/PLC/policy", { ...VALID, budgetWarnPercent: 70 });
  const kept = await put("/boards/PLC/policy", {
    ...VALID,
    budgetWarnPercent: undefined,
  });
  assert.equal(kept.status, 200, kept.text);
  assert.equal(stored()?.budgetWarnPercent, 70);
});

test("a budgetWarnPercent of 0, 100 or 80.5 answers 400 and the policy does not change", async () => {
  await put("/boards/PLC/policy", { ...VALID, budgetWarnPercent: 80 });
  for (const budgetWarnPercent of [0, 100, 80.5]) {
    await expectRefusal(
      { ...VALID, budgetWarnPercent },
      400,
      "invalid-budgetWarnPercent",
    );
  }
  assert.equal(stored()?.budgetWarnPercent, 80);
});

const accounts = await import("../services/orchestration/claude-accounts.js");
const ACCOUNT = "d4d4d4d4-0000-4000-8000-000000000004";
await accounts.upsertAccount({
  id: ACCOUNT,
  email: "policy@example.com",
  orgId: "org-policy",
  orgName: "Org",
  subscriptionType: "pro",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: "2026-12-01T00:00:00.000Z",
});

test("a registered default account is stored, an omitted one is kept and null clears it", async () => {
  const set = await put("/boards/PLC/policy", {
    ...VALID,
    defaultAccountId: ACCOUNT,
  });
  assert.equal(set.status, 200, set.text);
  assert.equal(stored()?.defaultAccountId, ACCOUNT);
  await put("/boards/PLC/policy", { ...VALID, defaultAccountId: undefined });
  assert.equal(stored()?.defaultAccountId, ACCOUNT);
  await put("/boards/PLC/policy", { ...VALID, defaultAccountId: "default" });
  assert.equal(stored()?.defaultAccountId, "default");
  await put("/boards/PLC/policy", { ...VALID, defaultAccountId: null });
  assert.equal(stored()?.defaultAccountId, null);
});

test("a malformed default account answers 400 invalid-defaultAccountId", async () => {
  for (const defaultAccountId of ["../x", 5, ""]) {
    await expectRefusal(
      { ...VALID, defaultAccountId },
      400,
      "invalid-defaultAccountId",
    );
  }
});

test("a default account that is not registered answers 400 and writes nothing", async () => {
  const before = JSON.stringify(stored());
  const got = await put("/boards/PLC/policy", {
    ...VALID,
    defaultAccountId: "e5e5e5e5-0000-4000-8000-000000000005",
  });
  assert.equal(got.status, 400, got.text);
  assert.match(got.text, /unknown-defaultAccountId/);
  assert.doesNotMatch(got.text, /@/);
  assert.equal(JSON.stringify(stored()), before);
});

test("Repository hooks start off and keep the saved value when the key is absent", async () => {
  const route = "/boards/PLC/policy";
  assert.equal(stored()?.repoHooks, false);
  await expectRefusal({ ...VALID, repoHooks: "yes" }, 400, "invalid-repoHooks");
  assert.equal((await put(route, { ...VALID, repoHooks: true })).status, 200);
  const { repoHooks, ...without } = VALID;
  assert.equal((await put(route, without)).body.board.policy.repoHooks, true);
  assert.equal(
    (await put(route, VALID)).body.board.policy.repoHooks,
    repoHooks,
  );
});
