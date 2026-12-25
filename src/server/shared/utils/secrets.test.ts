import test from "node:test";
import assert from "node:assert/strict";
import { maskSecrets, containsSecret } from "./secrets.js";

test("refusal covers credentials repeatedly without widening the protocol mask", () => {
  const value = "v".repeat(32);
  const narrow = [
    "ghp_",
    "gho_",
    "ghs_",
    "ghu_",
    "ghr_",
    "github_pat_",
    "sk-",
    "Bearer ",
    "eyJ",
    "token=",
    "access_token: ",
    "api_key=",
  ].map((prefix) => prefix + value);
  for (const token of narrow) assert.equal(maskSecrets(token), "[masked]");
  const wide = ["npm_", "xoxb-", "xoxa-", "AKIA"].map(
    (prefix) => prefix + value,
  );
  for (const token of wide) assert.equal(maskSecrets(token), token);
  for (const token of [
    ...narrow,
    ...wide,
    ["eyJ" + value, value, value].join("."),
    "db://" + value + ":" + value + "@" + value,
    "-----BEGIN " + "RSA PRIVATE KEY-----",
    '"api-key": "' + value + '"',
  ]) {
    assert.ok(containsSecret(token));
    assert.ok(containsSecret(token));
  }
  assert.equal(containsSecret("src/index.test.ts"), false);
});

test("refuses escaped assignments, URL credentials, command flags and key formats", () => {
  const value = "v".repeat(32);
  const fragments = [
    String.raw`{\"token\": \"` + value + String.raw`\"}`,
    "redis://:" + value + "@" + value,
    "db://" + value + ":" + value + "/" + value + "@" + value,
    "db://" + value + "@" + value + ":" + value + "@" + value,
    "curl -u " + value + ":" + value,
    "BEGIN PGP " + "PRIVATE KEY BLOCK",
    ...[
      "PASSWORD=",
      "AWS_SECRET_ACCESS_KEY=",
      "client_secret=",
      "API_KEY_PROD=",
      "--token ",
      "--api-key ",
      "Authorization: Basic ",
      "Authorization: token ",
      "ASIA",
      "AIza",
      "glpat-",
      "sk_live_",
      "xapp-",
    ].map((prefix) => prefix + value),
  ];
  for (const [index, text] of fragments.entries())
    assert.ok(containsSecret(text), String(index));
});
test("ordinary hyphenated words and dotted references are safe", () => {
  for (const text of [
    "task-runner",
    "disk-usage",
    "risk-free",
    "src/handoff.service.ts",
    "codex-protocol.test.ts",
    "process.env.HOME",
    ["registry", "npmjs", "org"].join("."),
    "a-".repeat(32768),
  ])
    assert.equal(containsSecret(text), false);
});

test("refuses secret assignments and password flags without widening the mask", () => {
  const value = "v".repeat(32);
  for (const prefix of [
    "SECRET=",
    "JWT_SECRET=",
    "SECRET_KEY=",
    "passwd=",
    "DB_PWD=",
    "private_key: ",
    "AWS_ACCESS_KEY=",
    "--password ",
    "--secret ",
    "--client-secret ",
  ]) {
    const text = prefix + value;
    assert.ok(containsSecret(text), prefix);
    assert.equal(maskSecrets(text), text);
  }
});

test("only MySQL's attached lowercase password flag refuses the command", () => {
  const value = "v".repeat(32);
  const command = "mysql -u " + value;
  assert.ok(containsSecret(command + " -p" + value));
  for (const text of [
    command + " -p " + value,
    command + " -P3306",
    "other -p" + value,
    "othermysql -p" + value,
    "mysql --version && other -p" + value,
    "mysql ".repeat(11000) + "-p",
  ])
    assert.equal(containsSecret(text), false);
});

test("escaped and embedded credentials refuse without changing the mask", () => {
  const value = "v".repeat(32);
  const url = "postgres://" + value + ":" + value;
  const cases = [
    "logs/openai_sk-proj-" + value + ".txt",
    "key_sk-" + value,
    String.raw`printf 'A\nsk-` + value + "'",
    String.raw`'X: 1\nBearer ` + value + "'",
    JSON.stringify({ url: url + "@" + value }).replaceAll("/", String.raw`\/`),
    url + " x@" + value + "/db",
    JSON.stringify({ Authorization: "Basic " + value }),
    "curl --user " + value + ":" + value,
    "--access-token " + value,
    "--auth-token " + value,
    JSON.stringify(["--token", value]),
    'os.environ["DB_PASSWORD"] = "' + value + '"',
    JSON.stringify(JSON.stringify(JSON.stringify({ password: value }))),
  ];
  assert.deepEqual(
    cases.flatMap((text, index) => (containsSecret(text) ? [] : [index])),
    [],
  );
});

test("URL authority and port checks ignore later references", () => {
  const value = "v".repeat(12);
  const url = "https://" + value;
  const port = url + ":4710";
  const scope = "@" + value + "/pkg";
  const contact = value + "@" + value + "." + "co";
  const cases = [
    "Docs: " + url + "/a. Note: run npm i " + scope,
    port + " works, mail me at " + contact,
    "see " + port + "/x\n[Historical user; item=abc:0]\n" + scope,
    "see " + port + "/x\n[Historical user; item=abc:0]\n" + contact,
    ...["/", "?", "#", " "].flatMap((separator) => [
      url + separator + "item=abc:0 " + scope,
      port + separator + "item=abc:0 " + scope,
    ]),
    url + ":" + value + "\n" + scope,
    url + ":" + value + " ".repeat(210) + scope,
    ("https://" + value + "/").repeat(3200) + " note: " + scope,
  ];
  assert.deepEqual(
    cases.flatMap((text, i) => (containsSecret(text) ? [i] : [])),
    [],
  );
  const password = "1".repeat(5);
  assert.ok(containsSecret(port + "/x " + url + ":" + password + "@" + value));
});
