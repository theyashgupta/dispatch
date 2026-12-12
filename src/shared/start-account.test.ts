import test from "node:test";
import assert from "node:assert/strict";
import { choiceRefusal, pickStartAccount } from "./start-account.js";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const GONE = "cccccccc-0000-4000-8000-000000000003";
const known = (id: string): boolean => id !== GONE;

const pick = (
  sessionAccount: string | undefined,
  boardDefault: string | null,
) =>
  pickStartAccount({
    sessionAccount,
    boardDefault,
    active: "default",
    isUsable: known,
  });

void test("a first start with no board default uses the global account", () => {
  assert.deepEqual(pick(undefined, null), {
    accountId: "default",
    source: "global",
  });
});

void test("a first start uses the board default over the global account", () => {
  assert.deepEqual(pick(undefined, A), { accountId: A, source: "board" });
});

void test("the card session account wins over the board default", () => {
  assert.deepEqual(pick(B, A), { accountId: B, source: "card" });
});

void test("a removed board default falls to the global account with a warning", () => {
  const got = pick(undefined, GONE);
  assert.equal(got.accountId, "default");
  assert.equal(got.source, "global");
  assert.match(got.warning ?? "", /board default account/);
});

void test("a removed session account falls to the board default with a warning", () => {
  const got = pick(GONE, A);
  assert.equal(got.accountId, A);
  assert.equal(got.source, "board");
  assert.match(got.warning ?? "", /account of this session/);
});

void test("a removed session account and no board default fall to the global account", () => {
  const got = pick(GONE, null);
  assert.equal(got.accountId, "default");
  assert.equal(got.source, "global");
  assert.match(got.warning ?? "", /account of this session/);
});

void test("a removed session account and a removed board default fall to the global account", () => {
  const got = pick(GONE, GONE);
  assert.equal(got.source, "global");
  assert.match(got.warning ?? "", /account of this session/);
});

void test("no warning names an email or an id", () => {
  for (const got of [pick(GONE, null), pick(undefined, GONE), pick(GONE, A)]) {
    assert.doesNotMatch(got.warning ?? "", /@|[0-9a-f]{8}-/);
  }
});

void test("a known account with a folder and a good login is not refused", () => {
  assert.equal(
    choiceRefusal({ known: true, folder: true, chainState: "available" }),
    null,
  );
  assert.equal(
    choiceRefusal({ known: true, folder: true, chainState: undefined }),
    null,
  );
});

void test("a limited account is not refused, the user chose it", () => {
  assert.equal(
    choiceRefusal({ known: true, folder: true, chainState: "limited" }),
    null,
  );
});

void test("each refusal has its own code in check order", () => {
  assert.equal(
    choiceRefusal({ known: false, folder: false, chainState: "needs-login" }),
    "account-unknown",
  );
  assert.equal(
    choiceRefusal({ known: true, folder: false, chainState: "needs-login" }),
    "account-folder-missing",
  );
  assert.equal(
    choiceRefusal({ known: true, folder: true, chainState: "needs-login" }),
    "account-signed-out",
  );
  assert.equal(
    choiceRefusal({ known: true, folder: true, chainState: "login-expired" }),
    "account-signed-out",
  );
});
