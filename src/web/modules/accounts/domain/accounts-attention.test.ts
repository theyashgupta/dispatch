import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountsAttentionCount,
  accountsAttentionText,
} from "./accounts-attention.js";

const exhausted = { since: "2026-12-07T00:00:00.000Z", earliestResetAt: null };

test("no data counts nothing", () => {
  assert.equal(accountsAttentionCount(undefined), 0);
});

test("healthy accounts on a working chain count nothing", () => {
  assert.equal(
    accountsAttentionCount({
      accounts: [{ state: "available" }, { state: "limited" }],
      chain: { exhausted: null },
    }),
    0,
  );
});

test("each account that needs a login or whose login expired counts one", () => {
  assert.equal(
    accountsAttentionCount({
      accounts: [
        { state: "needs-login" },
        { state: "login-expired" },
        { state: "near-limit" },
      ],
      chain: { exhausted: null },
    }),
    2,
  );
});

test("an exhausted chain adds one", () => {
  assert.equal(
    accountsAttentionCount({
      accounts: [{ state: "limited" }],
      chain: { exhausted },
    }),
    1,
  );
  assert.equal(
    accountsAttentionCount({
      accounts: [{ state: "needs-login" }],
      chain: { exhausted },
    }),
    2,
  );
});

test("the spoken tail is empty at 0 and counts one or more", () => {
  assert.equal(accountsAttentionText(0), "");
  assert.equal(accountsAttentionText(1), ", 1 needs attention");
  assert.equal(accountsAttentionText(3), ", 3 need attention");
});
