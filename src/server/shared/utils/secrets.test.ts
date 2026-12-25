import test from "node:test";
import assert from "node:assert/strict";
import { maskHistorySecrets, maskSecrets, containsSecret } from "./secrets.js";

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
    url + ":4710/x\n" + scope,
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

test("web links stop before prose, markup and scoped package references", () => {
  const value = "v".repeat(8);
  const contact = value + "@" + value + ".co";
  const scope = "@" + value + "/pkg";
  const url = "http://" + value + ":4710";
  const safe = [
    "It runs at " + url + ". Mail " + contact,
    "(" + url + ") ask " + contact,
    url + ", mail " + contact,
    "`" + url + "`" + scope,
    JSON.stringify({ proxy: url, d: { [scope]: "1" } }),
    "See https://" + value + ": ask @" + value,
    "http://[" + "::1]:4710/x mail " + contact,
    url + "/" + scope,
    ...["https", "ws", "wss", "HTTP"].flatMap((scheme) => [
      scheme + "://" + value + ":4710?" + scope,
      scheme + "://" + value + ":4710#" + scope,
      scheme + "://" + value + ":4710 " + scope,
    ]),
  ];
  for (const delimiter of ["`", '"']) {
    assert.ok(
      containsSecret("https://" + value + delimiter + value + ":pass" + scope),
    );
  }
  assert.deepEqual(
    safe.flatMap((text, index) => (containsSecret(text) ? [index] : [])),
    [],
  );
});

test("only web schemes exempt ports followed by a path", () => {
  const value = "v".repeat(8);
  const tail = "://" + value + ":" + "123/" + value + "@" + value + "/db";
  for (const scheme of ["postgres", "redis", "custom+https"]) {
    assert.ok(containsSecret(scheme + tail), scheme);
    assert.ok(
      containsSecret("https://" + value + "/ " + scheme + tail),
      scheme,
    );
  }
  for (const scheme of ["http", "https", "ws", "wss"]) {
    assert.equal(containsSecret(scheme + tail), false);
    assert.ok(
      containsSecret(
        scheme + "://" + value + ":" + value + "/" + value + "@" + value,
      ),
    );
  }
});

test("handoff scan refuses credentials and accepts ordinary references", () => {
  const value = "v".repeat(32);
  const other = "x".repeat(24);
  type Cases = Record<string, [string, string]>;
  const prefixed = (prefix: string): [string, string] => [
    "Found " + prefix + value,
    JSON.stringify({ data: prefix + other }),
  ];
  const connection = (scheme: string, password: string, user = other) =>
    scheme + "://" + user + ":" + password + "@" + value + "/db";
  const qualified = other + "@" + value;
  const dotted = qualified + "." + other;
  const username = (separator: string) => other + separator + value;
  const long = "v".repeat(201);
  const longer = "v".repeat(2000);
  const refuse: Cases = {
    ghp: prefixed("ghp_"),
    gho: prefixed("gho_"),
    ghs: prefixed("ghs_"),
    ghu: prefixed("ghu_"),
    ghr: prefixed("ghr_"),
    githubPat: prefixed("github_pat_"),
    npm: prefixed("npm_"),
    sk: prefixed("sk-"),
    bearer: prefixed("Bearer "),
    basicAuth: [
      "Authorization: Basic " + value,
      JSON.stringify({ Authorization: "Basic " + other }),
    ],
    tokenAuth: [
      "Authorization: token " + value,
      JSON.stringify({ Authorization: "token " + other }),
    ],
    jwt: [
      "eyJ" + [value, other, value].join("."),
      JSON.stringify({ data: "eyJ" + [other, value, other].join(".") }),
    ],
    webConnection: [
      connection("http", value),
      connection("https", other + "/" + value),
    ],
    databaseConnection: [
      connection("postgres", "12/" + value),
      connection("redis", other + " " + value),
    ],
    qualifiedDatabaseUser: [
      connection("postgres", value, qualified),
      connection("mysql", value, qualified),
    ],
    qualifiedWebAndMailUser: [
      connection("https", value, dotted) + "/r.git",
      connection("smtp", value, dotted),
    ],
    longWebPassword: [connection("http", long), connection("https", longer)],
    longDatabasePassword: [
      connection("postgres", long),
      connection("mysql", longer),
    ],
    userPath: [
      connection("postgres", value, username("/")),
      connection("postgres", value, username("#")),
    ],
    userQuery: [
      connection("postgres", value, username("?")),
      connection("postgres", value, "[" + other + "]"),
    ],
    userApostrophe: [
      connection("postgres", value, username("'")),
      connection("https", value, username("'")),
    ],
    userSpace: [
      connection("postgres", value, username(" ")),
      connection("https", value, username(" ")),
    ],
    userQuote: [
      connection("postgres", value, username('"')),
      connection("https", value, username('"')),
    ],
    userBacktick: [
      connection("postgres", value, username("`")),
      connection("https", value, username("`")),
    ],
    userBrackets: [
      connection("https", value, username("[")),
      connection("postgres", value, username("]")),
    ],
    newlinePassword: [
      connection("postgres", value + "\n" + other),
      connection("https", value + "\n" + other),
    ],
    bracketAssignment: [
      "user[password]=" + value,
      "config[api_key] = " + value,
    ],
    bracketLabel: ["env[TOKEN]: " + value, "[API_KEY]: " + value],
    nestedFormatting: ["**`API_KEY`**: " + value, "**`password`**: " + value],
    emphasizedKey: ["*API_KEY*: " + value, "***API_KEY***: " + value],
    formattedApiKey: ["`API_KEY`: " + value, "**API_KEY** = " + value],
    formattedPasswordAndKey: ["**Password**: " + value, "API key: " + value],
    basicAuthSeparators: [
      '"Authorization", "Basic ' + value + '"',
      "Authorization=Basic " + value,
    ],
    tokenAssignment: [
      "token=" + value,
      JSON.stringify({ access_token: other }),
    ],
    apiKeyAssignment: ["api_key=" + value, JSON.stringify({ apiKey: other })],
    passwordAssignment: [
      "PASSWORD=" + value,
      JSON.stringify({ db_password: other }),
    ],
    secretAssignment: [
      "SECRET=" + value,
      JSON.stringify({ client_secret: other }),
    ],
    secretFlags: [
      "--secret " + value,
      JSON.stringify(["--client-secret", other]),
    ],
    xox: ["xoxb-" + value, "xoxp-" + other],
    akia: prefixed("AKIA"),
    asia: prefixed("ASIA"),
    googleKey: prefixed("AIza"),
    gitlab: prefixed("glpat-"),
    stripe: prefixed("sk_live_"),
    xapp: prefixed("xapp-"),
    privateKey: [
      "-----BEGIN " + "PRIVATE KEY-----",
      "-----BEGIN RSA " + "PRIVATE KEY-----",
    ],
  };
  const url = "https://" + other + ":4710";
  const path = "src/modules/" + "task-runner.test.ts";
  const commit = "ab12cd34".repeat(5);
  const uuid = ["12345678", "1234", "4321", "8123", "abc".repeat(4)].join("-");
  const pass: Cases = {
    webLink: ["Open " + url + " in a browser.", JSON.stringify({ url })],
    filePath: ["Edit " + path + " first.", JSON.stringify({ path })],
    commit: ["Review commit " + commit + ".", JSON.stringify({ commit })],
    uuid: ["The request ID is " + uuid + ".", JSON.stringify({ id: uuid })],
  };
  const mismatches: string[] = [];
  for (const [table, expected] of [
    [refuse, true],
    [pass, false],
  ] as const) {
    for (const [kind, rows] of Object.entries(table)) {
      for (const [index, text] of rows.entries()) {
        if (containsSecret(text) !== expected)
          mismatches.push(kind + " " + index);
      }
    }
  }
  assert.deepEqual(mismatches, []);
});

test("history masks random secrets and preserves identifiers and URLs", () => {
  const token = "aB3_Xy9+".repeat(4);
  const other = "q7R/t6B-".repeat(4) + "==";
  const mixed = "ghJK34MN".repeat(4);
  const header = "item=toolu_" + "z8Qb3G".repeat(4) + "; status=ok";
  const hash = "aB3cD4eF".repeat(5);
  const uuid = ["aB3cD4eF", "1234", "4567", "8910", "aB3cD4eF1234"].join("-");
  const path = "src/lib/" + token + ".ts";
  const name = "readChatHistoryForTheLast" + "123Sessions";
  const method = "collectRecentMessagesFor" + "Provider42History";
  const url = "https://127.0.0.1/" + token;
  const masked = "[masked]";
  const cases = [
    ["URL after tab", "\\t" + url, "\\t" + url],
    ["URL after carriage return", "\\r" + url, "\\r" + url],
    ["URL after newline", "\\n" + url, "\\n" + url],
    ["double padding", token.slice(0, 30) + "==", masked],
    ["single padding", token.slice(0, 31) + "=", masked],
    ["tool id", header, header],
    ["short run", token.slice(1), token.slice(1)],
    ["assignment", "KEY=" + other, "KEY=" + masked],
    ["after tab", url + "\\t" + token, url + "\\t" + masked],
    ["after carriage return", url + "\\r" + token, url + "\\r" + masked],
    ["after newline", url + "\\n" + token, url + "\\n" + masked],
    ["class changes", mixed, masked],
    ["two secrets", token + " " + other, masked + " " + masked],
    ["trailing punctuation", other + ".", masked + "."],
    ["commit hash", hash, hash],
    ["UUID", uuid, uuid],
    ["file path", path, path],
    ["camelCase name", name, name],
    ["camelCase method", method, method],
    ["plain URL", url, url],
  ];
  for (const [label, input, expected] of cases)
    assert.equal(maskHistorySecrets(input), expected, label);
  assert.equal(maskSecrets(token), token);
  assert.equal(containsSecret(token), false);
});
