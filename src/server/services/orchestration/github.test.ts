import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { PrDetail } from "../../../shared/types.js";
import { getPullRequest, githubDetailTools } from "./github.js";

const real = { ...githubDetailTools };
const resolved: [string, string][] = [];

afterEach(() => {
  Object.assign(githubDetailTools, real);
  resolved.length = 0;
});

function fake(state: PrDetail["state"], fail = false): void {
  githubDetailTools.token = () => Promise.resolve("token");
  githubDetailTools.fetchPr = () =>
    Promise.resolve({ state } as unknown as PrDetail);
  githubDetailTools.resolveItem = (id, to) => {
    resolved.push([id, to]);
    return fail
      ? Promise.reject(new Error("disk full"))
      : Promise.resolve(true);
  };
}

test("a merged or closed detail resolves the row of the pull request once", async () => {
  fake("merged");
  await getPullRequest("acme", "api", 7);
  fake("closed");
  await getPullRequest("acme", "api", 8);
  assert.deepEqual(resolved, [
    ["github:acme/api#7", "merged"],
    ["github:acme/api#8", "closed"],
  ]);
});

test("an open detail resolves nothing", async () => {
  fake("open");
  await getPullRequest("acme", "api", 7);
  assert.deepEqual(resolved, []);
});

test("a failed resolve still answers the detail", async () => {
  fake("merged", true);
  const detail = await getPullRequest("acme", "api", 7);
  assert.equal(detail.state, "merged");
});
