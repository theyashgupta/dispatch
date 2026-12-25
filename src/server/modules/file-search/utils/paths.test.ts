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

for (const path of [
  ".envrc",
  "app.envrc",
  "a.env~",
  ".env.bak",
  "a_rsa",
  "b_ED25519",
  "c_ecdsa",
  ".pgpass",
  "x.pem.old",
  "x.KEY.bak",
  "x.tfvars",
  "x.tfstate.1",
  "x.keytab",
  "api-key.json",
  "private-key.yaml",
  "token.toml",
  "credentials.txt",
  "secret.ini",
  "password",
]) {
  test(`hides sensitive file ${path}`, () =>
    assert.equal(allowedPath(path), false));
}
for (const path of [
  "src/lib/env.ts",
  "vite-env.d.ts",
  "query-keys.ts",
  "src/keys/index.ts",
  "src/tokens/color.css",
  "api-key-form.tsx",
  "id_rsa.pub",
  "a_ed25519.pub",
]) {
  test(`keeps ordinary path ${path}`, () =>
    assert.equal(allowedPath(path), true));
}
