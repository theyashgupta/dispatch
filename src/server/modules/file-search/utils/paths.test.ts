import test from "node:test";
import assert from "node:assert/strict";
import { allowedPath, scorePath } from "./paths.js";

for (const path of [
  "../out",
  "a/../b",
  "/absolute",
  "C:/absolute",
  "a\\b",
  "a/.GiT/config",
  "NODE_MODULES/pkg",
  "a/.env",
  "A/.ENV.production",
  "config.env.local",
  "id_ed25519",
  "a/key.pem",
  "app.KEY",
  "key.p12",
  "credentials.json",
  ".git-credentials",
  ".npmrc",
  "secrets.yml",
  "a'b",
  'a"b',
  "a\nb",
  "a\u007fb",
]) {
  test(`rejects ${JSON.stringify(path)}`, () =>
    assert.equal(allowedPath(path), false));
}
test("subsequence score favors early compact matches", () => {
  assert.equal(scorePath("abc", "ac"), 5);
  assert.equal(scorePath("ac", "ac"), 0);
  assert.equal(scorePath("abc", "ca"), null);
});
