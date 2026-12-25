import { PUSH_HOSTS } from "./dto/index.js";
import { mintToken, clearToken } from "../../services/infra/remote-auth.js";
import assert from "node:assert/strict";
import {
  createDecipheriv,
  createECDH,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Card } from "../../../shared/types.js";
import fs from "node:fs";
import { VAPID_KEYS_PATH } from "../../shared/config/index.js";
import { setBoardRepository } from "../../store/board-repository.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { PushSubscriptionRow } from "./data/index.js";
import { sendPush, sendPushForCard } from "./push.service.js";

const rows: PushSubscriptionRow[] = [];
setBoardRepository(
  fakeBoardRepository({
    listPushSubscriptions: () => [...rows],
    removePushSubscription: (endpoint) => {
      const i = rows.findIndex((row) => row.endpoint === endpoint);
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
  }),
);
const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const fakeKeys = JSON.stringify({
  publicKeyJwk: pair.publicKey.export({ format: "jwk" }),
  privateKeyJwk: pair.privateKey.export({ format: "jwk" }),
});
afterEach(() => mock.restoreAll());

interface Sent {
  redirect?: RequestRedirect;
  endpoint: string;
  payload: Record<string, unknown>;
}

const sent: Sent[] = [];
const subscribers = new Map<
  string,
  { ua: ReturnType<typeof createECDH>; auth: Buffer }
>();

function subscribe(endpoint: string, origin: string): void {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = randomBytes(16);
  subscribers.set(endpoint, { ua, auth });
  rows.push({
    endpoint,
    p256dh: ua.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
    origin,
    createdAt: "2026-10-05T00:00:00.000Z",
  });
}

function decrypt(endpoint: string, body: Buffer): Record<string, unknown> {
  const { ua, auth } = subscribers.get(endpoint)!;
  const salt = body.subarray(0, 16);
  const serverKey = body.subarray(21, 21 + body[20]);
  const record = body.subarray(21 + body[20]);
  const prk = Buffer.from(
    hkdfSync(
      "sha256",
      ua.computeSecret(serverKey),
      auth,
      Buffer.concat([
        Buffer.from("WebPush: info\0"),
        ua.getPublicKey(),
        serverKey,
      ]),
      32,
    ),
  );
  const derive = (info: string, length: number) =>
    Buffer.from(hkdfSync("sha256", prk, salt, Buffer.from(info), length));
  const decipher = createDecipheriv(
    "aes-128-gcm",
    derive("Content-Encoding: aes128gcm\0", 16),
    derive("Content-Encoding: nonce\0", 12),
  );
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString()) as Record<
    string,
    unknown
  >;
}

beforeEach(() => {
  mock.method(fs, "existsSync", (file: unknown) => file === VAPID_KEYS_PATH);
  mock.method(fs, "readFileSync", (file: unknown) => {
    assert.equal(file, VAPID_KEYS_PATH);
    return fakeKeys;
  });

  sent.length = 0;
  rows.length = 0;
  mock.method(globalThis, "fetch", (endpoint: string, init: RequestInit) => {
    sent.push({
      endpoint,
      redirect: init.redirect,
      payload: decrypt(endpoint, Buffer.from(init.body as Uint8Array)),
    });
    return Promise.resolve(new Response(null, { status: 201 }));
  });
});

test("sendPush sends the title and body to every subscription", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1:4700");
  subscribe(`https://${PUSH_HOSTS[0]}/two`, "192.0.2.2");
  await sendPush({ title: "Claude account moved", body: "Updated" });
  assert.deepEqual(sent.map((s) => s.endpoint).sort(), [
    `https://${PUSH_HOSTS[0]}/one`,
    `https://${PUSH_HOSTS[0]}/two`,
  ]);
  for (const { payload } of sent) {
    assert.equal(payload.title, "Claude account moved");
    assert.equal(payload.body, "Updated");
    assert.equal(payload.cardId, undefined);
  }
});

test("sendPush turns a url path into a link on each row's own origin", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1:4700");
  subscribe(`https://${PUSH_HOSTS[0]}/two`, "192.0.2.2");
  await sendPush({ title: "t", body: "b", url: "/#/accounts" });
  const urls = Object.fromEntries(sent.map((s) => [s.endpoint, s.payload.url]));
  assert.equal(
    urls[`https://${PUSH_HOSTS[0]}/one`],
    "http://127.0.0.1:4700/#/accounts",
  );
  assert.equal(
    urls[`https://${PUSH_HOSTS[0]}/two`],
    "https://192.0.2.2/#/accounts",
  );
});

test("sendPush drops the link of a row whose origin smuggles userinfo", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/bad`, "192.0.2.1@192.0.2.2");
  await sendPush({ title: "t", body: "b", url: "/#/accounts" });
  assert.equal(sent[0]?.payload.url, undefined);
});

test("sendPushForCard keeps its card title, fallback body and card link", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1:4700");
  const card = { id: "card-1", identifier: "LOCAL-7" } as Card;
  await sendPushForCard(card, undefined);
  await sendPushForCard(card, "  Pick a file  ");
  assert.equal(sent[0]?.payload.title, "LOCAL-7 - Needs Input");
  assert.equal(sent[0]?.payload.body, "Waiting on your input");
  assert.equal(sent[1]?.payload.body, "Pick a file");
  assert.equal(sent[0]?.payload.cardId, "card-1");
  assert.equal(sent[0]?.payload.url, "http://127.0.0.1:4700/?card=card-1");
});

test("sendPushForCard sends nothing for a repeated notice", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1:4700");
  const card = { id: "card-1", identifier: "LOCAL-7" } as Card;
  await sendPushForCard(
    { ...card, notice: { key: "turn_ended", repeat: true } },
    "Text.",
  );
  assert.equal(sent.length, 0);
  await sendPushForCard({ ...card, notice: { key: "turn_ended" } }, "Text.");
  assert.equal(sent.length, 1);
});

test("sendPushForCard caps a long reason at 500 characters", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1:4700");
  await sendPushForCard(
    { id: "c", identifier: "L-1" } as Card,
    "x".repeat(900),
  );
  assert.equal((sent[0].payload.body as string).length, 500);
});

test("stored push requests never follow redirects", async () => {
  subscribe(`https://${PUSH_HOSTS[0]}/one`, "127.0.0.1");
  await sendPush({ title: "t", body: "b" });
  assert.equal(sent[0]?.redirect, "manual");
});
test("unknown stored push services receive nothing", async () => {
  subscribe("https://192.0.2.1/p", "127.0.0.1");
  await sendPush({ title: "t", body: "b" });
  assert.equal(sent.length, 0);
});

test("first mint after a restart prunes stale remote subscriptions", () => {
  clearToken();
  subscribe("https://192.0.2.1/p", "192.0.2.1");
  subscribe("https://192.0.2.1/l", "127.0.0.1");
  mintToken();
  assert.deepEqual(
    rows.map((row) => row.origin),
    ["127.0.0.1"],
  );
  clearToken();
});

test("revoking the remote token removes only remote subscriptions", () => {
  mintToken();
  subscribe("https://192.0.2.1/p", "192.0.2.1");
  subscribe("https://192.0.2.1/l", "127.0.0.1");
  clearToken();
  assert.deepEqual(
    rows.map((row) => row.origin),
    ["127.0.0.1"],
  );
});

test("skipping an unsupported stored endpoint warns once without the path", async (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  subscribe("https://192.0.2.1/private-path", "127.0.0.1");
  await sendPush({ title: "t", body: "b" });
  const messages = warn.mock.calls.map((call) =>
    JSON.stringify(call.arguments),
  );
  assert.equal(
    messages.filter((line) =>
      line.includes("[push] skipped unsupported endpoint"),
    ).length,
    1,
  );
  assert.doesNotMatch(messages.join(" "), /private-path/);
});
