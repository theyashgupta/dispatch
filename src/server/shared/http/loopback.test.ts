import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { isLocalRequest } from "./loopback.js";

for (const [host, origin, expected] of [
  ["localhost:4700", "http://localhost:4700", true],
  ["127.0.0.1:4700", "http://127.0.0.1:4700", true],
  ["[::1]:4700", "http://[::1]:4700", true],
  ["localhost:4700", "http://localhost:3000", false],
  ["127.0.0.1:4700", "http://localhost:4700", false],
  ["localhost:4700", undefined, true],
  ["localhost:4700", "null", false],
  ["localhost:4700", "invalid", false],
  ["localhost:4700", "", false],
  ["localhost", "http://localhost", true],
  ["localhost", "http://localhost:80", true],
  ["LOCALHOST:4700", "http://localhost:4700", true],
  ["localhost:4700", "http://LOCALHOST:4700", true],
  [undefined, "http://localhost:4700", true],
  ["", "http://localhost:4700", false],
  [undefined, "https://example.com", false],
  ["abc.trycloudflare.com", "https://abc.trycloudflare.com", false],
] as const) {
  test(`isLocalRequest returns ${expected} for Host ${host} and Origin ${origin}`, () => {
    const req = { headers: { host, origin } } as IncomingMessage;
    assert.equal(isLocalRequest(req), expected);
  });
}
