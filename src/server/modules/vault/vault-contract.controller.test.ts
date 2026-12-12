import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const paths = await import("../../shared/config/index.js");
for (const p of [
  paths.VAULT_METADATA_PATH,
  paths.VAULT_VALUES_PATH,
  paths.ENV_VAULT_SCHEMA_PATH,
  paths.ENV_VAULT_VALUES_PATH,
]) {
  assert.ok(p.startsWith(env.root), `${p} escaped the isolated root`);
}
const { rebuildSources } = await import("../../adapters/source-gateway.js");
const express = (await import("express")).default;
const { vaultRouter } = await import("../../routes/vault.route.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");

rebuildSources({ linearApiKey: "k", sources: { linear: { apiKey: "k" } } });
const app = express();
app.use("/api", express.json(), vaultRouter);
app.use(httpErrorHandler);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

type Case = [
  method: string,
  route: string,
  body: unknown,
  status: number,
  text: string,
];

const TS = "<ts>";
const err = (error: string, name?: string) =>
  JSON.stringify(name === undefined ? { error } : { error, name });
const key = (
  name: string,
  purpose: string,
  filled: boolean,
  hasPrevious: boolean,
) => ({
  name,
  purpose,
  createdAt: TS,
  updatedAt: TS,
  filled,
  hasPrevious,
});
const ok = (value: unknown) => JSON.stringify(value);

const LONG_NAME = "A".repeat(65);
const BAD_NAMES = ["lower", "A-B", "1ABC", "a b", LONG_NAME];

/**
 * Send one request and return the status and the body text with each timestamp replaced.
 *
 * @remarks The two timestamps are the only fields that change from run to run, so the rest of the
 * body is compared as exact text, key order included.
 */
async function call(
  method: string,
  route: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const res = await fetch(base + route, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await res.text();
  const text = JSON.stringify(
    JSON.parse(raw, (field: string, value: unknown) =>
      field === "createdAt" || field === "updatedAt" ? TS : value,
    ),
  );
  return { status: res.status, text };
}

/**
 * Run each case in order against the router and compare the status and the body text.
 */
function runCases(title: string, cases: Case[]): void {
  void test(title, async () => {
    for (const [method, route, body, status, text] of cases) {
      const res = await call(method, route, body);
      const label = `${method} ${route} ${JSON.stringify(body)}`;
      assert.equal(res.status, status, label);
      assert.equal(res.text, text, label);
    }
  });
}

runCases("the vault routes answer the success contract", [
  ["GET", "/vault", undefined, 200, ok({ keys: [], envVaultAvailable: false })],
  [
    "POST",
    "/vault",
    { name: "LINEAR_API_KEY", purpose: "test" },
    200,
    ok({ key: key("LINEAR_API_KEY", "test", false, false) }),
  ],
  [
    "GET",
    "/vault",
    undefined,
    200,
    ok({
      keys: [{ ...key("LINEAR_API_KEY", "test", false, false), usedBy: [] }],
      envVaultAvailable: false,
    }),
  ],
  [
    "POST",
    "/vault",
    { name: "DUP", purpose: "p", value: "one" },
    200,
    ok({ key: key("DUP", "p", true, false) }),
  ],
  ["GET", "/vault/DUP/value", undefined, 200, ok({ value: "one" })],
  [
    "PUT",
    "/vault/DUP/value",
    { value: "two" },
    200,
    ok({ key: key("DUP", "p", true, true) }),
  ],
  ["GET", "/vault/DUP/value", undefined, 200, ok({ value: "two" })],
  ["GET", "/vault/DUP/previous", undefined, 200, ok({ value: "one" })],
  [
    "PATCH",
    "/vault/DUP",
    { purpose: "  q  " },
    200,
    ok({ key: key("DUP", "q", true, true) }),
  ],
  ["DELETE", "/vault/LINEAR_API_KEY", undefined, 200, ok({ ok: true })],
  ["POST", "/vault/import", undefined, 200, ok({ imported: [], skipped: [] })],
]);

runCases("POST /vault answers the 400 and 409 contract", [
  ...[
    undefined,
    [],
    {},
    { name: 5 },
    { name: null },
    { name: "" },
    ...BAD_NAMES.map((name) => ({ name, purpose: "p" })),
    { name: "lower", purpose: "", value: "" },
  ].map((body): Case => ["POST", "/vault", body, 400, err("invalid-name")]),
  ...[undefined, null, 5, "", "   ", "a\nb", "a\rb", "p".repeat(201)].map(
    (purpose): Case => [
      "POST",
      "/vault",
      { name: "ABC", purpose },
      400,
      err("invalid-purpose", "ABC"),
    ],
  ),
  [
    "POST",
    "/vault",
    { name: "ABC", purpose: "", value: "a\nb" },
    400,
    err("invalid-purpose", "ABC"),
  ],
  ...["", 5, null, false].map((value): Case => [
    "POST",
    "/vault",
    { name: "ABC", purpose: "p", value },
    400,
    err("missing-value", "ABC"),
  ]),
  ...["a\nb", "a\rb", "v".repeat(8193), "é".repeat(4097)].map((value): Case => [
    "POST",
    "/vault",
    { name: "ABC", purpose: "p", value },
    400,
    err("invalid-value", "ABC"),
  ]),
  [
    "POST",
    "/vault",
    { name: "DUP", purpose: "other" },
    409,
    err("name-exists", "DUP"),
  ],
]);

runCases("the key routes answer the 400 and 404 contract", [
  ...BAD_NAMES.map((name): Case => [
    "PUT",
    `/vault/${name}/value`,
    { value: "v" },
    400,
    err("invalid-name"),
  ]),
  ["PUT", "/vault/lower/value", { value: "" }, 400, err("invalid-name")],
  ...[undefined, [], {}, { value: "" }, { value: 5 }].map((body): Case => [
    "PUT",
    "/vault/DUP/value",
    body,
    400,
    err("missing-value", "DUP"),
  ]),
  ...["a\nb", "a\rb", "v".repeat(8193)].map((value): Case => [
    "PUT",
    "/vault/DUP/value",
    { value },
    400,
    err("invalid-value", "DUP"),
  ]),
  ["PUT", "/vault/NOPE/value", { value: "v" }, 404, err("not-found", "NOPE")],
  ...["value", "previous"].flatMap((which): Case[] => [
    ...BAD_NAMES.map((name): Case => [
      "GET",
      `/vault/${name}/${which}`,
      undefined,
      400,
      err("invalid-name"),
    ]),
    ["GET", `/vault/NOPE/${which}`, undefined, 404, err("not-found", "NOPE")],
  ]),
  ...BAD_NAMES.map((name): Case => [
    "PATCH",
    `/vault/${name}`,
    { purpose: "p" },
    400,
    err("invalid-name"),
  ]),
  ...[
    undefined,
    [],
    {},
    { purpose: 5 },
    { purpose: "" },
    { purpose: "  " },
    { purpose: "a\nb" },
    { purpose: "a\rb" },
    { purpose: "p".repeat(201) },
  ].map((body): Case => [
    "PATCH",
    "/vault/DUP",
    body,
    400,
    err("invalid-purpose", "DUP"),
  ]),
  ["PATCH", "/vault/NOPE", { purpose: "p" }, 404, err("not-found", "NOPE")],
  ...BAD_NAMES.map((name): Case => [
    "DELETE",
    `/vault/${name}`,
    undefined,
    400,
    err("invalid-name"),
  ]),
  ["DELETE", "/vault/NOPE", undefined, 404, err("not-found", "NOPE")],
]);

void test("the env-vault import answers the import contract", async () => {
  fs.mkdirSync(path.dirname(paths.ENV_VAULT_SCHEMA_PATH), { recursive: true });
  fs.writeFileSync(paths.ENV_VAULT_SCHEMA_PATH, "ONE=  # first\nDUP=  # d\n");
  fs.writeFileSync(paths.ENV_VAULT_VALUES_PATH, "ONE='1'\n");
  try {
    for (const [method, route, body, status, text] of [
      [
        "POST",
        "/vault/import",
        undefined,
        200,
        ok({ imported: ["ONE"], skipped: ["DUP"] }),
      ],
      [
        "GET",
        "/vault",
        undefined,
        200,
        ok({
          keys: [
            { ...key("DUP", "q", true, true), usedBy: [] },
            { ...key("ONE", "first", true, false), usedBy: [] },
          ],
          envVaultAvailable: true,
        }),
      ],
    ] satisfies Case[]) {
      assert.deepEqual(await call(method, route, body), { status, text });
    }
  } finally {
    fs.rmSync(paths.ENV_VAULT_SCHEMA_PATH, { force: true });
    fs.rmSync(paths.ENV_VAULT_VALUES_PATH, { force: true });
  }
});

void test("a malformed metadata file answers the 500 contract", async () => {
  const good = fs.readFileSync(paths.VAULT_METADATA_PATH);
  fs.writeFileSync(paths.VAULT_METADATA_PATH, "not json");
  fs.writeFileSync(paths.ENV_VAULT_SCHEMA_PATH, "TWO=  # second\n");
  try {
    for (const [method, route, body, status, text] of [
      ["GET", "/vault", undefined, 500, err("vault-read-failed")],
      [
        "POST",
        "/vault",
        { name: "ABC", purpose: "p" },
        500,
        err("vault-write-failed"),
      ],
      [
        "PUT",
        "/vault/DUP/value",
        { value: "v" },
        500,
        err("vault-write-failed"),
      ],
      ["GET", "/vault/DUP/value", undefined, 200, ok({ value: "two" })],
      ["PATCH", "/vault/DUP", { purpose: "p" }, 500, err("vault-write-failed")],
      ["DELETE", "/vault/DUP", undefined, 500, err("vault-write-failed")],
      ["POST", "/vault/import", undefined, 500, err("vault-import-failed")],
    ] satisfies Case[]) {
      assert.deepEqual(
        await call(method, route, body),
        { status, text },
        `${method} ${route}`,
      );
    }
  } finally {
    fs.writeFileSync(paths.VAULT_METADATA_PATH, good);
    fs.rmSync(paths.ENV_VAULT_SCHEMA_PATH, { force: true });
  }
});
