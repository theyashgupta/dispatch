import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

isolateEnv();
const { prMergeTools: tools, squashMerge } = await import("./pr-merge.js");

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
