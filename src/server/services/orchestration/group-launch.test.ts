import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Config } from "../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { actionableCard } = await import("./card-target.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const {
  createAndStartGroup,
  createGroup,
  startGroup,
  requireOrchestrationConfig,
} = await import("./group-launch.js");

await store.load();
const CONFIG = { linearApiKey: "k" } as Config;
setOrchestrationConfig(CONFIG);

const repo = path.join(env.root, "repo");
fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
const workspace = { folder: repo, repos: [{ path: repo, base: "main" }] };

after(() => {
  env.cleanup();
});

const local = async (title: string) =>
  (await store.createLocalCard(DEFAULT_BOARD_KEY, title, "")).id;

const groupCount = () =>
  store.listCards(DEFAULT_BOARD_KEY).filter((c) => c.source === "group").length;

void test("createGroup mints the group with its workspace and starts no session", async () => {
  const a = await local("a");
  const b = await local("b");
  const card = await createGroup(DEFAULT_BOARD_KEY, {
    title: "grp",
    memberIds: [a, b],
    workspace,
  });
  assert.equal(card.source, "group");
  assert.equal(store.getCard(a)?.groupId, card.id);
  assert.equal(store.getCard(card.id)?.workspace?.folder, repo);
  assert.equal(store.isStarting(card.id), false);
  assert.equal(store.getCard(card.id)?.tmuxSession, undefined);
});

void test("createGroup refuses an ineligible member with every offending id and mints nothing", async () => {
  const a = await local("c");
  const before = groupCount();
  await assert.rejects(
    createGroup(DEFAULT_BOARD_KEY, {
      title: "grp",
      memberIds: [a, "ghost"],
      workspace,
    }),
    (err: unknown) =>
      err instanceof ConflictError &&
      err.status === 409 &&
      JSON.stringify(err.details) === '{"ineligibleIds":["ghost"]}',
  );
  assert.equal(groupCount(), before);
  assert.equal(store.getCard(a)?.groupId, undefined);
});

void test("createGroup refuses a workspace with no repository and mints nothing", async () => {
  const a = await local("no-repo-a");
  const b = await local("no-repo-b");
  const before = groupCount();
  await assert.rejects(
    createGroup(DEFAULT_BOARD_KEY, {
      title: "grp",
      memberIds: [a, b],
      workspace: { folder: repo, repos: [] },
    }),
    (err: unknown) =>
      err instanceof ValidationError &&
      err.status === 400 &&
      err.details?.code === "no-repositories",
  );
  assert.equal(groupCount(), before);
  assert.equal(store.getCard(a)?.groupId, undefined);
});

void test("createGroup answers no workspace for an empty selection on a board with repositories", async () => {
  const a = await local("sel-a");
  const b = await local("sel-b");
  await store.addWorkspaceFolder(DEFAULT_BOARD_KEY, repo);
  try {
    await assert.rejects(
      createGroup(DEFAULT_BOARD_KEY, {
        title: "grp",
        memberIds: [a, b],
        workspace: { folder: repo, repos: [] },
      }),
      { message: "No workspace selected for this group" },
    );
  } finally {
    await store.removeWorkspaceFolder(DEFAULT_BOARD_KEY, repo);
  }
});

void test("createGroup refuses an unknown playbook", async () => {
  const a = await local("d");
  const b = await local("e");
  await assert.rejects(
    createGroup(DEFAULT_BOARD_KEY, {
      title: "grp",
      memberIds: [a, b],
      playbook: "nope",
      workspace,
    }),
    (err: unknown) =>
      err instanceof ValidationError &&
      err.code === "unknown playbook" &&
      err.details?.variant === "playbook",
  );
});

void test("createGroup refuses a missing workspace, a flag-like base and a missing repository", async () => {
  const a = await local("f");
  const b = await local("g");
  const refused = async (
    input: Partial<Parameters<typeof createGroup>[1]>,
    code: string,
  ) =>
    assert.rejects(
      createGroup(DEFAULT_BOARD_KEY, {
        title: "grp",
        memberIds: [a, b],
        ...input,
      }),
      (err: unknown) => err instanceof ValidationError && err.code === code,
    );
  await refused({}, "No workspace selected for this group");
  await refused(
    { workspace: { folder: repo, repos: [{ path: repo, base: "-x" }] } },
    "invalid base branch",
  );
  await refused(
    {
      workspace: {
        folder: repo,
        repos: [{ path: path.join(env.root, "gone"), base: "main" }],
      },
    },
    "Can't start: a selected repo is missing",
  );
  assert.equal(store.getCard(a)?.groupId, undefined);
});

void test("createGroup answers the config error after the member check", async () => {
  const a = await local("h");
  const b = await local("i");
  setOrchestrationConfig(null as unknown as Config);
  try {
    await assert.rejects(
      createGroup(DEFAULT_BOARD_KEY, {
        title: "grp",
        memberIds: [a, "ghost"],
        workspace,
      }),
      ConflictError,
    );
    await assert.rejects(
      createGroup(DEFAULT_BOARD_KEY, {
        title: "grp",
        memberIds: [a, b],
        workspace,
      }),
      (err: unknown) =>
        err instanceof ValidationError &&
        err.code === "orchestration config is not loaded" &&
        err.details?.variant === "config",
    );
    assert.throws(() => requireOrchestrationConfig(), ValidationError);
  } finally {
    setOrchestrationConfig(CONFIG);
  }
});

void test("startGroup starts the session with the direction, config and playbook", () => {
  const calls: unknown[][] = [];
  void startGroup(
    "card-1",
    { extraDirection: "go", playbook: "pb" },
    CONFIG,
    (...args) => {
      calls.push(args);
      return Promise.resolve();
    },
  );
  void startGroup("card-2", {}, CONFIG, (...args) => {
    calls.push(args);
    return Promise.resolve();
  });
  assert.deepEqual(calls, [
    ["card-1", "go", CONFIG, { playbook: "pb" }],
    ["card-2", "", CONFIG, { playbook: undefined }],
  ]);
});

void test("startGroup gives the chosen account to the session starter", () => {
  const calls: unknown[][] = [];
  void startGroup("card-3", { accountId: "default" }, CONFIG, (...args) => {
    calls.push(args);
    return Promise.resolve();
  });
  assert.deepEqual(calls, [
    ["card-3", "", CONFIG, { playbook: undefined, account: "default" }],
  ]);
});

void test("createAndStartGroup refuses a chosen account that cannot run and mints no group", async () => {
  const a = await local("acct-a");
  const b = await local("acct-b");
  const before = groupCount();
  await assert.rejects(
    createAndStartGroup(
      DEFAULT_BOARD_KEY,
      { title: "grp", memberIds: [a, b], workspace },
      { accountId: "99999999-0000-4000-8000-000000000009" },
    ),
    (err: unknown) =>
      err instanceof ConflictError &&
      err.status === 409 &&
      err.code === "account-unknown",
  );
  assert.equal(groupCount(), before);
  assert.equal(store.getCard(a)?.groupId, undefined);
});

void test("startGroup resolves a failure for a thrown start and for a start error left on the card", async () => {
  const id = await local("start-outcome");
  assert.deepEqual(await startGroup(id, {}, CONFIG, () => Promise.resolve()), {
    ok: true,
  });
  assert.deepEqual(
    await startGroup(id, {}, CONFIG, () => Promise.reject(new Error("boom"))),
    { ok: false, reason: "start failed" },
  );
  assert.deepEqual(
    await startGroup(id, {}, CONFIG, () =>
      store.setStartError(id, {
        step: "creating worktrees",
        stderr: "fatal",
        variant: "generic",
      }),
    ),
    { ok: false, reason: "start failed at creating worktrees" },
  );
});

void test("createGroup names cards with history without sending ineligible ids or minting a group", async () => {
  const a = store.getCard(await local("used"))!;
  const b = store.getCard(await local("fresh"))!;
  await store.resumeSession(a.id, { session: "dsp-used" });
  const before = groupCount();
  const refuse = async (memberIds: string[], message: string) => {
    await assert.rejects(
      createGroup(DEFAULT_BOARD_KEY, { title: "grp", memberIds, workspace }),
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        assert.equal(err.status, 409);
        assert.equal(err.message, message);
        assert.equal(err.details, undefined);
        return true;
      },
    );
    assert.equal(groupCount(), before);
    assert.equal(store.getCard(a.id)?.groupId, undefined);
    assert.equal(store.getCard(b.id)?.groupId, undefined);
  };
  const first = `${a.identifier} has session history and cannot join a group`;
  await refuse([a.id, b.id], first);
  await store.setCardWorkspace(b.id, workspace);
  assert.ok(await store.reserveNewSession(b.id, b.identifier));
  const second = `${b.identifier} has session history and cannot join a group`;
  await refuse([a.id, b.id], `${first}. ${second}`);
  await refuse(
    ["ghost", a.id],
    `ghost is unknown and cannot join a group. ${first}`,
  );
});

void test("an existing group can start, move to Done and unwind with a live member", async () => {
  const a = await local("member");
  const b = await local("other");
  const group = await createGroup(DEFAULT_BOARD_KEY, {
    title: "existing",
    memberIds: [a, b],
    workspace,
  });
  await store.completeStart(a, undefined, {
    tmuxSession: "dsp-fake",
    workspacePath: "/fake",
    branch: "work",
  });
  await store.moveCardManual(a, "todo");
  const sessionId = store.getCard(a)?.activeSessionId;
  assert.ok(sessionId);
  const starts: string[] = [];
  const started = await startGroup(group.id, {}, CONFIG, (id) => {
    starts.push(id);
    return Promise.resolve();
  });
  assert.deepEqual(starts, [group.id]);
  assert.deepEqual(started, { ok: true });
  await store.moveCardManual(group.id, "done");
  const member = store.getCard(a)!;
  assert.equal(member.groupId, group.id);
  assert.equal(member.column, "done");
  assert.equal(member.tmuxSession, "dsp-fake");
  assert.equal(member.cleanupDueAt, undefined);
  assert.throws(() => actionableCard(a), /card is grouped under/);
  assert.equal((await store.unwindGroup(group.id, "todo")).ok, true);
  assert.equal(store.getCard(group.id), undefined);
  for (const id of [a, b]) {
    assert.equal(store.getCard(id)?.groupId, undefined);
    assert.equal(store.getCard(id)?.column, "todo");
  }
  assert.equal(store.getCard(a)?.activeSessionId, sessionId);
  assert.equal(store.getCard(a)?.tmuxSession, "dsp-fake");
});

void test("createGroup reports history acquired during workspace validation", async () => {
  const a = store.getCard(await local("late session"))!;
  const b = await local("fresh");
  const before = groupCount();
  const pending = createGroup(DEFAULT_BOARD_KEY, {
    title: "race",
    memberIds: [a.id, b],
    workspace,
  });
  await Promise.all([
    store.resumeSession(a.id, { session: "dsp-used" }),
    assert.rejects(pending, {
      status: 409,
      message: `${a.identifier} has session history and cannot join a group`,
      details: undefined,
    }),
  ]);
  assert.equal(groupCount(), before);
  assert.equal(store.getCard(a.id)?.groupId, undefined);
  assert.equal(store.getCard(b)?.groupId, undefined);
});

void test("createGroup accepts a failed first start", async () => {
  const a = await local("failed");
  const b = await local("fresh");
  await store.setCardWorkspace(a, workspace);
  await store.setStartError(a, { step: "setup", stderr: "failed" });
  const group = await createGroup(DEFAULT_BOARD_KEY, {
    title: "group",
    memberIds: [a, b],
    workspace,
  });
  assert.equal(store.getCard(a)?.groupId, group.id);
});

void test("createGroup names a starting member alongside a used member", async (t) => {
  const starting = store.getCard(await local("starting"))!;
  const used = store.getCard(await local("used"))!;
  await store.resumeSession(used.id, { session: "dsp-used" });
  t.mock.method(store, "isStarting", (id: string) => id === starting.id);
  await assert.rejects(
    createGroup(DEFAULT_BOARD_KEY, {
      title: "group",
      memberIds: [starting.id, used.id],
      workspace,
    }),
    {
      status: 409,
      message: `${starting.identifier} is starting and cannot join a group. ${used.identifier} has session history and cannot join a group`,
    },
  );
});

void test("a start during workspace validation blocks grouping before the first step", async () => {
  const a = await local("starting");
  const b = await local("fresh");
  const before = groupCount();
  const input = { title: "group", memberIds: [a, b], workspace };
  const pending = createGroup(DEFAULT_BOARD_KEY, input);
  store.beginStart(a);
  try {
    await assert.rejects(pending, {
      status: 409,
      details: { ineligibleIds: [a] },
    });
    assert.equal(groupCount(), before);
    assert.equal(store.getCard(a)?.groupId, undefined);
    assert.equal(store.getCard(b)?.groupId, undefined);
  } finally {
    store.endStart(a);
  }
  const group = await createGroup(DEFAULT_BOARD_KEY, input);
  assert.equal(store.getCard(a)?.groupId, group.id);
});
