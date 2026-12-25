import test from "node:test";
import assert from "node:assert/strict";
import { allowedPath } from "./paths.js";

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

test("hides key variants, credential backups, scripts and environment folders", () => {
  const denied = [
    "id_rsa_old",
    "id_rsa-backup",
    "id_ed25519_github",
    "id_ed25519_sk",
    "credentials.bak",
    "credentials.json.bak",
    "credentials.enc",
    "secrets.sh",
    "secrets/prod.txt",
    "credentials/prod.json",
    "env.local",
    "env.production",
    "app.env-prod",
    "x.env/notes.ts",
    ".npmrc.bak",
    ".netrc~",
    "_netrc",
    "tokens.json",
    "keys.json",
  ];
  const paths = denied.flatMap((name) => [name, "src/" + name.toUpperCase()]);
  assert.deepEqual(
    paths.filter((name) => allowedPath(name)),
    [],
  );
  assert.equal(allowedPath("dir/x.env", true), false);
});
test("retains source files with key-like names", () => {
  const paths = [
    "test_rsa.py",
    "crypto_rsa.go",
    "verify_ecdsa.test.ts",
    "load.pem.test.ts",
    "api.key.ts",
    "environment.ts",
    "keyboard.ts",
    "src/lib/env.ts",
    "id_ed25519_sk.pub",
  ];
  assert.deepEqual(
    paths.filter((name) => !allowedPath(name)),
    [],
  );
});
test("cloud configuration is excluded at every depth", () => {
  const folders = [".kube", ".docker", ".gnupg", ".config/gcloud", ".azure"];
  assert.deepEqual(
    folders.filter((dir) => allowedPath("src/" + dir.toUpperCase() + "/data")),
    [],
  );
  assert.equal(allowedPath("src/.config/gcloud", true), false);
});

test("secret words do not hide source, documentation or assets", () => {
  const paths = [
    "src/env/server.ts",
    "src/secrets/index.ts",
    "src/credentials/form.tsx",
    "docs/api-keys.md",
    "docs/adr/board-secrets.md",
    "icons/key.svg",
    "img/token.png",
    "reset-password.html",
    "tokens.less",
    "token.dart",
    "my-secrets/guide.md",
    "env.example.ts",
  ];
  assert.deepEqual(
    paths.filter((name) => !allowedPath(name)),
    [],
  );
  for (const dir of ["src/env", "src/secrets", "src/credentials"])
    assert.equal(allowedPath(dir, true), true);
});
test("secret words in a parent or filename hide data and backups", () => {
  const paths = [
    "secrets/prod.txt",
    "credentials/prod.json",
    "credentials copy.json",
    "credentials 2.json",
    "x.env copy",
    "server.pem copy",
    "server.pem-bak",
    "awsCredentials.json",
    "my-secrets/prod.yaml",
    "api key.ini",
    "env/local",
    "auth-token/db.cfg",
    "appKeys.xml",
    "apiKey copy.properties",
    "tokens.json 2",
    "secrets/config.csv.bak",
    "keys/cache.enc~",
    "api-keys/setup.sh-bak",
  ];
  assert.deepEqual(
    paths.filter((name) => allowedPath(name)),
    [],
  );
});

test("hides environment and private key variants and credential stores", () => {
  const names = [
    "x.env.production.local",
    "x.env.qa",
    "x.env.preview",
    "x.env.orig",
    "app.env_old",
    "server.pem.orig",
    "server.key.1",
    "server.key copy.txt",
    "app.pem~previous",
    "server.key-backup2",
    "id_rsa2",
    "deploy_rsa_old",
    "deploy_ed25519_sk",
    "credentials.json.orig",
    "credentials.db",
    "credentials.plist",
    "secrets.ps1",
  ];
  const paths = names.flatMap((name) => [name, "src/" + name.toUpperCase()]);
  assert.deepEqual(
    paths.filter((name) => allowedPath(name)),
    [],
  );
});

test("hides every .env prefix in files and folders at any depth", () => {
  for (const name of [
    ".env1",
    ".env2",
    ".envfile",
    ".env\u2028file.ts",
    ".environment",
    ".envs/prod.txt",
    ".envs/.production/.django",
    ".env.js",
    ".env.local.js",
    ".env.php",
    ".env.test.ts",
  ]) {
    assert.equal(allowedPath(name), false, name);
    assert.equal(allowedPath("src/lib/" + name.toUpperCase()), false, name);
  }
  assert.equal(allowedPath("src/.EnVs", true), false);
});

test("keeps source files with environment and key markers", () => {
  for (const name of [
    "server.key.test.ts",
    "load.pem.test.ts",
    "config.env.test.ts",
    "test_rsa.py",
    "crypto_rsa.go",
    "src/lib/env.ts",
    "deploy_ed25519_sk.pub",
  ])
    assert.equal(allowedPath(name), true, name);
});

test("ordinary project files stay visible under secret-like folder names", () => {
  const paths = [
    "packages/tokens/package.json",
    "packages/design-tokens/package.json",
    "packages/env/package.json",
    "src/tokens/colors.json",
    "services/token-service/Dockerfile",
    "src/keys/README",
    "src/keys/settings.json",
    "src/keys/setup.sh",
    "packages/design-credentials/package.json",
    "packages/api-keys/package.json",
    "packages/secrets-service/package.json",
  ];
  assert.deepEqual(
    paths.filter((name) => !allowedPath(name)),
    [],
  );
});
