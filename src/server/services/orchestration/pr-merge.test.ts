import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

isolateEnv();
const { prMergeTools: tools, squashMerge } = await import("./pr-merge.js");
const review = await import("./pr-review-session.js");

const SHA = "a".repeat(40);
let pr = {
  state: "open" as "open" | "closed" | "merged",
  headSha: SHA,
  author: "mchen",
  mergeableState: "clean" as string | null,
};
const calls: string[] = [];
let session: { id: string; state: string } | null = null;

Object.assign(tools, {
  prState: () => Promise.resolve(pr),
  merge: (_o: string, _r: string, n: number, sha: string) => {
    calls.push(`merge ${n} ${sha}`);
    return Promise.resolve();
  },
  session: () => Promise.resolve(session),
  stopReview: (id: string, reason: string) => {
    calls.push(`stop ${id} ${reason}`);
    return Promise.resolve();
  },
  resolveItem: (o: string, r: string, n: number) => {
    calls.push(`resolve ${o}/${r}#${n}`);
    return Promise.resolve(true);
  },
  pollNow: () => {
    calls.push("poll");
    return true;
  },
});

beforeEach(() => {
  calls.length = 0;
  session = null;
  pr = {
    state: "open",
    headSha: SHA,
    author: "mchen",
    mergeableState: "clean",
  };
});

test("a clean merge squashes at the confirmed head, stops a live review, resolves the row and polls", async () => {
  session = { id: "acme__api__12", state: "live" };
  await squashMerge("acme", "api", 12, SHA);
  assert.deepEqual(calls, [
    `merge 12 ${SHA}`,
    "stop acme__api__12 merged",
    "resolve acme/api#12",
    "poll",
  ]);
});

test("an unstable pull request merges; a stopped review is not stopped again", async () => {
  pr.mergeableState = "unstable";
  session = { id: "acme__api__12", state: "stopped" };
  await squashMerge("acme", "api", 12, SHA);
  assert.deepEqual(calls, [`merge 12 ${SHA}`, "resolve acme/api#12", "poll"]);
});

test("the server refuses before GitHub when the pull request is blocked, dirty, checking, moved or not open", async () => {
  for (const [over, code] of [
    [{ mergeableState: "blocked" }, "merge-blocked"],
    [{ mergeableState: "dirty" }, "merge-blocked"],
    [{ mergeableState: "draft" }, "merge-blocked"],
    [{ mergeableState: null }, "merge-blocked"],
    [{ headSha: "b".repeat(40) }, "head-moved"],
    [{ state: "merged" }, "pr-not-open"],
  ] as const) {
    pr = {
      ...pr,
      mergeableState: "clean",
      headSha: SHA,
      state: "open",
      ...over,
    };
    await assert.rejects(squashMerge("acme", "api", 12, SHA), { code });
  }
  assert.deepEqual(calls, [], "the GitHub fake would accept, nothing was sent");
});

const START = {
  owner: "acme",
  repo: "api",
  number: 12,
  playbook: "Colleague review",
  model: "claude-opus-5-5",
  effort: "high",
  capUsd: 3,
};

test("a review start, Run again, Recheck or chat send during a merge is refused", async () => {
  let release = () => {};
  const merge = tools.merge;
  tools.merge = (_o: string, _r: string, n: number, sha: string) => {
    calls.push(`merge ${n} ${sha}`);
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  const merging = squashMerge("acme", "api", 12, SHA);
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(review.startReview(START), { code: "review-running" });
  await assert.rejects(review.runAgain("acme__api__12"), {
    code: "run-in-progress",
  });
  await assert.rejects(review.recheckFinding("acme__api__12", "r1", "f1"), {
    code: "run-in-progress",
  });
  await assert.rejects(review.sendReviewInput("acme__api__12", "hi", []), {
    code: "run-in-progress",
  });
  release();
  await merging;
  tools.merge = merge;
  assert.deepEqual(calls, [`merge 12 ${SHA}`, "resolve acme/api#12", "poll"]);
});

test("a merge during a review start is refused before GitHub, and a merge after it runs", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = review.prReviewTools.loadPlaybooks;
  review.prReviewTools.loadPlaybooks = () => gate.then(() => []);
  const starting = review.startReview(START).catch(() => null);
  await assert.rejects(squashMerge("acme", "api", 12, SHA), {
    code: "review-busy",
  });
  assert.deepEqual(calls, []);
  release();
  await starting;
  review.prReviewTools.loadPlaybooks = load;
  await squashMerge("acme", "api", 12, SHA);
  assert.deepEqual(calls, [`merge 12 ${SHA}`, "resolve acme/api#12", "poll"]);
});

test("a merge during Run again is refused before GitHub, and the lock is free after it", async () => {
  const again = review.runAgain("acme__api__12").catch(() => null);
  await assert.rejects(squashMerge("acme", "api", 12, SHA), {
    code: "review-busy",
  });
  assert.deepEqual(calls, []);
  await again;
  await squashMerge("acme", "api", 12, SHA);
  assert.deepEqual(calls, [`merge 12 ${SHA}`, "resolve acme/api#12", "poll"]);
});

test(
  "a merge during an account move of the review is refused before GitHub, and a merge after the move runs",
  { timeout: 15000 },
  async () => {
    const accounts = await import("./claude-accounts.js");
    const { writeReviewSession } = await import("../../store/review.store.js");
    const fs = await import("node:fs");
    const ACCOUNT_B = "44444444-4444-4444-8444-444444444444";
    await accounts.upsertAccount({
      id: ACCOUNT_B,
      email: "b@example.com",
      orgId: "org",
      orgName: "Org",
      subscriptionType: "max",
      createdAt: "2026-12-01T00:00:00.000Z",
      lastLoginAt: "2026-12-01T00:00:00.000Z",
    });
    fs.mkdirSync(accounts.accountDir(ACCOUNT_B), { recursive: true });
    await writeReviewSession({
      id: "acme__api__14",
      owner: "acme",
      repo: "api",
      number: 14,
      author: "mchen",
      isMine: false,
      repoPath: "/repo",
      worktreePath: "/repo-14",
      runtime: "stream",
      state: "live",
      latestHeadSha: SHA,
      runs: [],
      posts: [],
    });
    let release = () => {};
    let stopping = false;
    let signalStop = () => {};
    const stopStarted = new Promise<void>((resolve) => {
      signalStop = resolve;
    });
    const stopStream = review.prReviewTools.stopStream;
    review.prReviewTools.stopStream = () => {
      stopping = true;
      signalStop();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    try {
      const moving = review.moveReviewAccount("acme__api__14", ACCOUNT_B);
      await Promise.race([stopStarted, moving]);
      assert.equal(stopping, true, "the move reached the stop of the child");
      await assert.rejects(squashMerge("acme", "api", 14, SHA), {
        code: "review-busy",
      });
      assert.deepEqual(calls, []);
      release();
      assert.equal(await moving, "moved");
    } finally {
      review.prReviewTools.stopStream = stopStream;
    }
    await squashMerge("acme", "api", 14, SHA);
    assert.deepEqual(calls, [`merge 14 ${SHA}`, "resolve acme/api#14", "poll"]);
  },
);

test("a move holds the merge lock after the account write until the child stops", async () => {
  const accounts = await import("./claude-accounts.js");
  const { readReviewSession, writeReviewSession } =
    await import("../../store/review.store.js");
  const fs = await import("node:fs");
  const accountId = "55555555-5555-4555-8555-555555555555";
  const id = "acme__api__15";
  await accounts.upsertAccount({
    id: accountId,
    email: "c@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accounts.accountDir(accountId), { recursive: true });
  await writeReviewSession({
    id,
    owner: "acme",
    repo: "api",
    number: 15,
    author: "mchen",
    isMine: false,
    repoPath: "/repo",
    worktreePath: "/repo-15",
    runtime: "stream",
    state: "live",
    latestHeadSha: SHA,
    runs: [],
    posts: [],
  });
  let release = () => {};
  const stopped = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { stopStream } = review.prReviewTools;
  let signalStop = () => {};
  const stopStarted = new Promise<void>((resolve) => {
    signalStop = resolve;
  });
  review.prReviewTools.stopStream = () => {
    signalStop();
    return stopped;
  };
  let settled = false;
  const moving = review.moveReviewAccount(id, accountId).finally(() => {
    settled = true;
  });
  try {
    await stopStarted;
    assert.equal((await readReviewSession(id))?.claudeAccountId, undefined);
    await assert.rejects(squashMerge("acme", "api", 15, SHA), {
      code: "review-busy",
    });
    assert.equal(settled, false);
    assert.deepEqual(calls, []);
  } finally {
    release();
    review.prReviewTools.stopStream = stopStream;
    await moving;
  }
  assert.equal(await moving, "moved");
  assert.equal((await readReviewSession(id))?.claudeAccountId, accountId);
});

test("a GitHub refusal reaches the caller and nothing is stopped or resolved", async () => {
  session = { id: "acme__api__12", state: "live" };
  tools.merge = () => Promise.reject(new Error("Head branch was modified"));
  await assert.rejects(squashMerge("acme", "api", 12, SHA), /Head branch/);
  assert.deepEqual(calls, []);
});

test("two merges of the same pull request at the same time send one merge to GitHub", async () => {
  tools.merge = (_o: string, _r: string, n: number, sha: string) => {
    calls.push(`merge ${n} ${sha}`);
    return new Promise((resolve) => setTimeout(resolve, 20));
  };
  await Promise.all([
    squashMerge("acme", "api", 12, SHA),
    squashMerge("acme", "api", 12, SHA),
  ]);
  assert.equal(calls.filter((c) => c.startsWith("merge ")).length, 1);
  await squashMerge("acme", "api", 12, SHA);
  assert.equal(calls.filter((c) => c.startsWith("merge ")).length, 2);
});

test("a merge at another head while a merge runs is refused as busy and sends nothing", async () => {
  const other = "b".repeat(40);
  const first = squashMerge("acme", "api", 12, SHA);
  await assert.rejects(squashMerge("acme", "api", 12, other), {
    code: "review-busy",
  });
  await first;
  assert.deepEqual(
    calls.filter((c) => c.startsWith("merge ")),
    [`merge 12 ${SHA}`],
  );
  assert.equal(await squashMerge("acme", "api", 12, SHA), undefined);
});
