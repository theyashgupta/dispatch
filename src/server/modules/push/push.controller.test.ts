import { PUSH_HOSTS } from "./dto/index.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Request, Response } from "express";
import { test } from "node:test";
import { setBoardRepository } from "../../store/board-repository.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import { pushRouter } from "./push.controller.js";

const ENDPOINT = `https://${PUSH_HOSTS[0]}/abc`;
const KEYS = { p256dh: "p", auth: "a" };

function post(
  url: string,
  body: unknown,
  host = "127.0.0.1",
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = {
      method: url === "/push/public-key" ? "GET" : "POST",
      url,
      headers: { host },
      body,
    };
    const res = {
      statusCode: 200,
      status(n: number) {
        this.statusCode = n;
        return this;
      },
      json(value: unknown) {
        resolve({ status: this.statusCode, text: JSON.stringify(value) });
      },
    };
    pushRouter(req as Request, res as unknown as Response, reject);
  });
}

async function expectError(
  route: string,
  body: unknown,
  status: number,
  error: string,
): Promise<void> {
  const res = await post(route, body);
  assert.equal(res.status, status);
  assert.equal(res.text, JSON.stringify({ error }));
}

test("GET /push/public-key answers 500 push-key-read-failed when the key file is corrupt", async (t) => {
  t.mock.method(console, "error", () => undefined);
  t.mock.method(fs, "existsSync", () => true);
  t.mock.method(fs, "readFileSync", () => "not json");
  const res = await post("/push/public-key", undefined);
  assert.equal(res.status, 500);
  assert.equal(res.text, '{"error":"push-key-read-failed"}');
});

for (const route of ["/push/subscribe", "/push/unsubscribe"]) {
  test(`POST ${route} with no body answers 400 invalid-endpoint`, async () => {
    await expectError(route, undefined, 400, "invalid-endpoint");
  });

  test(`POST ${route} with an array body answers 400 invalid-endpoint`, async () => {
    await expectError(route, [], 400, "invalid-endpoint");
  });

  test(`POST ${route} with a bad endpoint answers 400 invalid-endpoint`, async () => {
    const bad: unknown[] = [
      undefined,
      5,
      "",
      "http://192.0.2.1/abc",
      "https://",
      "https:// /x",
      `https://${"a".repeat(2041)}`,
    ];
    for (const endpoint of bad) {
      await expectError(
        route,
        { endpoint, keys: KEYS },
        400,
        "invalid-endpoint",
      );
    }
  });
}

test("POST /push/subscribe with no keys answers 400 invalid-keys", async () => {
  await expectError(
    "/push/subscribe",
    { endpoint: ENDPOINT },
    400,
    "invalid-keys",
  );
});

test("POST /push/subscribe with bad keys answers 400 invalid-keys", async () => {
  const long = "k".repeat(513);
  const bad: unknown[] = [
    "keys",
    5,
    [],
    {},
    { p256dh: "p" },
    { auth: "a" },
    { p256dh: "", auth: "a" },
    { p256dh: "p", auth: "" },
    { p256dh: 1, auth: "a" },
    { p256dh: "p", auth: 1 },
    { p256dh: long, auth: "a" },
    { p256dh: "p", auth: long },
  ];
  for (const keys of bad) {
    await expectError(
      "/push/subscribe",
      { endpoint: ENDPOINT, keys },
      400,
      "invalid-keys",
    );
  }
});

test("POST /push/subscribe reports the endpoint failure before the keys failure", async () => {
  await expectError(
    "/push/subscribe",
    { endpoint: "nope", keys: "bad" },
    400,
    "invalid-endpoint",
  );
});

function postWithHost(host: string, body: unknown) {
  return post("/push/subscribe", body, host);
}

test("POST /push/subscribe from a non-loopback host with no known public host answers 400 unknown-origin", async () => {
  const res = await postWithHost("192.0.2.1", {
    endpoint: ENDPOINT,
    keys: KEYS,
  });
  assert.equal(res.status, 400);
  assert.equal(res.text, '{"error":"unknown-origin"}');
});

test("POST /push/subscribe reports the keys failure before the origin failure", async () => {
  const res = await postWithHost("192.0.2.1", { endpoint: ENDPOINT });
  assert.equal(res.status, 400);
  assert.equal(res.text, '{"error":"invalid-keys"}');
});

test("POST /push/subscribe answers 500 push-subscribe-failed when the store is not open", async (t) => {
  t.mock.method(console, "error", () => undefined);
  await expectError(
    "/push/subscribe",
    { endpoint: ENDPOINT, keys: KEYS },
    500,
    "push-subscribe-failed",
  );
});

test("POST /push/unsubscribe answers 500 push-unsubscribe-failed when the store is not open", async (t) => {
  t.mock.method(console, "error", () => undefined);
  await expectError(
    "/push/unsubscribe",
    { endpoint: ENDPOINT },
    500,
    "push-unsubscribe-failed",
  );
});

test("POST /push/subscribe answers 400 too-many-subscriptions when the store refuses the row", async () => {
  setBoardRepository(fakeBoardRepository({ addPushSubscription: () => false }));
  await expectError(
    "/push/subscribe",
    { endpoint: ENDPOINT, keys: KEYS },
    400,
    "too-many-subscriptions",
  );
});

test("refusing an unsupported subscription warns without the endpoint path", async (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  await expectError(
    "/push/subscribe",
    { endpoint: "https://192.0.2.1/private-path", keys: KEYS },
    400,
    "invalid-endpoint",
  );
  const messages = warn.mock.calls.map((call) =>
    JSON.stringify(call.arguments),
  );
  assert.equal(
    messages.filter((line) => line.includes("[push] refused invalid endpoint"))
      .length,
    1,
  );
  assert.doesNotMatch(messages.join(" "), /private-path/);
});
